-- M5: email campaigns (sequences), sends, unsubscribe, bounce/complaint handling,
-- send caps and per-org auto-pause.
--
-- Human control (spec §1, §6.5): a campaign can only be activated when every
-- step's draft is approved, and it only ever sends to leads who agreed to
-- marketing emails and haven't unsubscribed, bounced or complained.

create type public.campaign_status as enum ('draft', 'awaiting_approval', 'active', 'paused', 'completed');
create type public.enrollment_status as enum ('active', 'completed', 'stopped');
create type public.send_status as enum ('queued', 'sent', 'delivered', 'failed', 'bounced', 'complained', 'skipped');

-- ---------------------------------------------------------------- leads + orgs
alter table public.leads
  add column unsubscribe_token uuid not null default gen_random_uuid(),
  add column email_bounced_at timestamptz,
  add column complained_at timestamptz;
create unique index leads_unsubscribe_token_key on public.leads (unsubscribe_token);

alter table public.organizations
  add column email_paused_at timestamptz,
  add column email_paused_reason text check (char_length(email_paused_reason) <= 300);

-- Global caps, kept below the email provider's plan limits (Joshua checks them).
alter table public.app_settings
  add column email_daily_cap integer not null default 80 check (email_daily_cap >= 0),
  add column email_monthly_cap integer not null default 2500 check (email_monthly_cap >= 0),
  add column email_sending_paused boolean not null default false;

-- ---------------------------------------------------------------- campaigns
create table public.campaigns (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  brand_id uuid not null references public.brands (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 120),
  goal text check (char_length(goal) <= 600),
  channel text not null default 'email' check (channel = 'email'),
  -- {bands: [], statuses: [], sources: [], form_id: uuid|null}
  audience_filter jsonb not null default '{}'::jsonb,
  ai_footer boolean not null default false,
  status public.campaign_status not null default 'draft',
  activated_at timestamptz,
  activated_by uuid references auth.users (id) on delete set null,
  paused_reason text check (char_length(paused_reason) <= 300),
  completed_at timestamptz,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index campaigns_org_idx on public.campaigns (org_id, created_at desc);
create trigger campaigns_touch before update on public.campaigns
  for each row execute function private.touch_updated_at();

create table public.campaign_steps (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  campaign_id uuid not null references public.campaigns (id) on delete cascade,
  position integer not null check (position >= 1),
  -- Wait before this step: from enrolment for step 1, from the previous send otherwise.
  delay_hours integer not null default 0 check (delay_hours between 0 and 2160),
  draft_id uuid not null references public.drafts (id) on delete restrict,
  created_at timestamptz not null default now(),
  unique (campaign_id, position)
);
create index campaign_steps_campaign_idx on public.campaign_steps (campaign_id, position);

create table public.campaign_enrollments (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  campaign_id uuid not null references public.campaigns (id) on delete cascade,
  lead_id uuid not null references public.leads (id) on delete cascade,
  next_position integer not null default 1,
  next_send_at timestamptz,
  status public.enrollment_status not null default 'active',
  stopped_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (campaign_id, lead_id)
);
create index enrollments_due_idx on public.campaign_enrollments (next_send_at) where status = 'active';
create trigger enrollments_touch before update on public.campaign_enrollments
  for each row execute function private.touch_updated_at();

create table public.sends (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  campaign_id uuid not null references public.campaigns (id) on delete cascade,
  campaign_step_id uuid not null references public.campaign_steps (id) on delete cascade,
  lead_id uuid references public.leads (id) on delete set null,
  status public.send_status not null default 'queued',
  provider_message_id text,
  is_mock boolean not null default false,
  subject text check (char_length(subject) <= 300),
  -- Links in this email, in order; the click redirect only goes to these.
  links jsonb not null default '[]'::jsonb,
  error text check (char_length(error) <= 500),
  sent_at timestamptz,
  delivered_at timestamptz,
  opened_at timestamptz,
  clicked_at timestamptz,
  created_at timestamptz not null default now(),
  unique (campaign_step_id, lead_id)
);
create index sends_org_idx on public.sends (org_id, created_at desc);
create index sends_provider_idx on public.sends (provider_message_id) where provider_message_id is not null;
create index sends_day_idx on public.sends (created_at) where status <> 'skipped';

-- ---------------------------------------------------------------- RLS
alter table public.campaigns enable row level security;
alter table public.campaign_steps enable row level security;
alter table public.campaign_enrollments enable row level security;
alter table public.sends enable row level security;

create policy campaigns_select on public.campaigns for select to authenticated
  using (private.is_org_member(org_id));
create policy campaign_steps_select on public.campaign_steps for select to authenticated
  using (private.is_org_member(org_id));
create policy enrollments_select on public.campaign_enrollments for select to authenticated
  using (private.is_org_member(org_id));
create policy sends_select on public.sends for select to authenticated
  using (private.is_org_member(org_id));

revoke insert, update, delete on public.campaigns, public.campaign_steps,
  public.campaign_enrollments, public.sends from authenticated, anon;
revoke all on public.campaigns, public.campaign_steps, public.campaign_enrollments, public.sends from anon;

-- ---------------------------------------------------------------- dispatch
-- Claims due sends atomically (safe to run concurrently): skips leads who've
-- lost consent, enforces the global daily/monthly caps, the org's monthly cap
-- and pauses, records a 'queued' send per (step, lead) exactly once, and
-- advances each enrolment to its next step. Returns the sends to deliver.
create or replace function public.claim_due_sends(p_limit integer, p_org_monthly_caps jsonb default '{}'::jsonb)
returns setof public.sends
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_settings public.app_settings;
  v_day_count integer;
  v_month_count integer;
  v_budget integer;
  e record;
  v_step public.campaign_steps;
  v_next public.campaign_steps;
  v_lead public.leads;
  v_send public.sends;
  v_org_cap integer;
  v_org_month integer;
begin
  select * into v_settings from public.app_settings where id for update;
  if v_settings.email_sending_paused then
    return;
  end if;
  select count(*) into v_day_count from public.sends
   where status not in ('skipped', 'failed') and created_at >= date_trunc('day', now());
  select count(*) into v_month_count from public.sends
   where status not in ('skipped', 'failed') and created_at >= date_trunc('month', now());
  v_budget := least(p_limit,
                    v_settings.email_daily_cap - v_day_count,
                    v_settings.email_monthly_cap - v_month_count);
  if v_budget <= 0 then
    return;
  end if;

  for e in
    select ce.*, c.status as campaign_status, o.email_paused_at, o.deleted_at as org_deleted
      from public.campaign_enrollments ce
      join public.campaigns c on c.id = ce.campaign_id
      join public.organizations o on o.id = ce.org_id
     where ce.status = 'active' and ce.next_send_at <= now()
       and c.status = 'active' and c.deleted_at is null
       and o.email_paused_at is null and o.deleted_at is null
     order by ce.next_send_at
     limit v_budget
     for update of ce skip locked
  loop
    select * into v_step from public.campaign_steps
     where campaign_id = e.campaign_id and position = e.next_position;
    if v_step.id is null then
      update public.campaign_enrollments set status = 'completed', next_send_at = null where id = e.id;
      continue;
    end if;

    select * into v_lead from public.leads where id = e.lead_id;
    if v_lead.id is null or not v_lead.email_marketing_consent or v_lead.unsubscribed_at is not null
       or v_lead.email_bounced_at is not null or v_lead.complained_at is not null
       or coalesce(v_lead.email, '') = '' then
      update public.campaign_enrollments
         set status = 'stopped', next_send_at = null, stopped_reason = 'no_consent'
       where id = e.id;
      continue;
    end if;

    -- Per-org monthly cap (plan limit passed in by the app; absent = unlimited).
    v_org_cap := (p_org_monthly_caps ->> e.org_id::text)::integer;
    if v_org_cap is not null then
      select count(*) into v_org_month from public.sends
       where org_id = e.org_id and status not in ('skipped', 'failed')
         and created_at >= date_trunc('month', now());
      if v_org_month >= v_org_cap then
        continue;
      end if;
    end if;

    insert into public.sends (org_id, campaign_id, campaign_step_id, lead_id, status)
    values (e.org_id, e.campaign_id, v_step.id, e.lead_id, 'queued')
    on conflict (campaign_step_id, lead_id) do nothing
    returning * into v_send;

    select * into v_next from public.campaign_steps
     where campaign_id = e.campaign_id and position = e.next_position + 1;
    if v_next.id is null then
      update public.campaign_enrollments set status = 'completed', next_send_at = null,
             next_position = e.next_position + 1 where id = e.id;
    else
      update public.campaign_enrollments
         set next_position = e.next_position + 1,
             next_send_at = now() + make_interval(hours => v_next.delay_hours)
       where id = e.id;
    end if;

    if v_send.id is not null then
      return next v_send;
    end if;
    v_send := null;
    v_next := null;
  end loop;

  -- Campaigns with no active enrolments left are complete.
  update public.campaigns c set status = 'completed', completed_at = now()
   where c.status = 'active'
     and not exists (select 1 from public.campaign_enrollments ce
                      where ce.campaign_id = c.id and ce.status = 'active');
end;
$$;
revoke execute on function public.claim_due_sends(integer, jsonb) from public, anon, authenticated;
grant execute on function public.claim_due_sends(integer, jsonb) to service_role;

-- ---------------------------------------------------------------- unsubscribe
-- One-click unsubscribe by the token in every campaign email (anyone holding
-- the link; the token is a random UUID). Honoured immediately.
create or replace function public.unsubscribe_lead(p_token uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_lead public.leads;
  v_org text;
begin
  select * into v_lead from public.leads where unsubscribe_token = p_token;
  if v_lead.id is null then
    return jsonb_build_object('ok', false);
  end if;
  select name into v_org from public.organizations where id = v_lead.org_id;
  if v_lead.unsubscribed_at is null then
    update public.leads set unsubscribed_at = now() where id = v_lead.id;
    update public.campaign_enrollments set status = 'stopped', next_send_at = null,
           stopped_reason = 'unsubscribed'
     where lead_id = v_lead.id and status = 'active';
    insert into public.lead_events (org_id, lead_id, type) values (v_lead.org_id, v_lead.id, 'unsubscribed');
  end if;
  return jsonb_build_object('ok', true, 'org_name', v_org, 'org_id', v_lead.org_id, 'lead_id', v_lead.id);
end;
$$;
revoke execute on function public.unsubscribe_lead(uuid) from public, anon, authenticated;
grant execute on function public.unsubscribe_lead(uuid) to service_role;
