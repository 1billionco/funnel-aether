-- Preserve the same role and ownership predicates while evaluating auth.uid once.
alter policy profiles_select on public.profiles using (user_id = (select auth.uid()) or private.shares_org_with(user_id));
alter policy profiles_update on public.profiles using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
alter policy feedback_insert on public.feedback with check (user_id = (select auth.uid()) and (org_id is null or private.is_org_member(org_id)));
alter policy feedback_select on public.feedback using (user_id = (select auth.uid()));

-- Only newly claimed sends participate in automatic recovery. Inspect legacy queues manually.
alter table public.sends add column lease_until timestamptz;
create index sends_retry_idx on public.sends(lease_until) where status='queued';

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
  if not found or v_settings.email_sending_paused or coalesce(p_limit,0) <= 0 then
    return;
  end if;
  -- Netlify workers live at most 15 minutes. Never retry beyond Resend's
  -- 24-hour idempotency window. Keep the original send ID for every attempt.
  update public.sends set status='failed', error='Delivery unknown. Reconcile with provider before resending.'
    where status='queued' and lease_until <= now() and created_at <= now()-interval '23 hours';
  for v_send in
    update public.sends set lease_until = now()+interval '20 minutes'
    where id in (select q.id from public.sends q
                 join public.campaigns c on c.id=q.campaign_id and c.org_id=q.org_id
                 join public.organizations o on o.id=q.org_id
                 where q.status='queued' and q.lease_until <= now()
                   and c.status <> 'paused' and o.email_paused_at is null
                 order by q.lease_until limit p_limit for update of q skip locked)
    returning *
  loop
    return next v_send;
    p_limit := p_limit - 1;
  end loop;
  if p_limit <= 0 then return; end if;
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
    select ce.*, o.plan, o.market, c.status as campaign_status, o.email_paused_at, o.deleted_at as org_deleted
      from public.campaign_enrollments ce
      join public.campaigns c on c.id = ce.campaign_id and c.org_id = ce.org_id
      join public.organizations o on o.id = ce.org_id
     where ce.status = 'active' and ce.next_send_at <= now()
       and c.status = 'active' and c.deleted_at is null
       and o.email_paused_at is null and o.deleted_at is null
       -- Do not advance a sequence while an earlier delivery remains unresolved.
       and not exists (select 1 from public.sends pending where pending.campaign_id=ce.campaign_id
                       and pending.lead_id=ce.lead_id and pending.status='queued')
     order by ce.next_send_at
     for update of ce skip locked
  loop
    select * into v_step from public.campaign_steps
     where campaign_id = e.campaign_id and org_id=e.org_id and position = e.next_position;
    if v_step.id is null then
      update public.campaign_enrollments set status = 'completed', next_send_at = null where id = e.id;
      continue;
    end if;

    select * into v_lead from public.leads where id = e.lead_id and org_id=e.org_id;
    if v_lead.id is null or not v_lead.email_marketing_consent or v_lead.unsubscribed_at is not null
       or v_lead.email_bounced_at is not null or v_lead.complained_at is not null
       or coalesce(v_lead.email, '') = '' then
      update public.campaign_enrollments
         set status = 'stopped', next_send_at = null, stopped_reason = 'no_consent'
       where id = e.id;
      continue;
    end if;

    -- Per-org monthly cap (plan limit passed in by the app; absent = unlimited).
    v_org_cap := coalesce((p_org_monthly_caps ->> e.org_id::text)::integer,
      (p_org_monthly_caps ->> (e.plan::text || ':' || e.market::text))::integer);
    if p_org_monthly_caps ? 'strict' and v_org_cap is null then
      raise exception 'Unknown plan or market';
    end if;
    if v_org_cap is not null then
      select count(*) into v_org_month from public.sends
       where org_id = e.org_id and status not in ('skipped', 'failed')
         and created_at >= date_trunc('month', now());
      if v_org_month >= v_org_cap then
        continue;
      end if;
    end if;

    insert into public.sends (org_id, campaign_id, campaign_step_id, lead_id, status, lease_until)
    values (e.org_id, e.campaign_id, v_step.id, e.lead_id, 'queued', now()+interval '20 minutes')
    on conflict (campaign_step_id, lead_id) do nothing
    returning * into v_send;

    select * into v_next from public.campaign_steps
     where campaign_id = e.campaign_id and org_id=e.org_id and position = e.next_position + 1;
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
      v_budget := v_budget - 1;
      exit when v_budget <= 0;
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

-- Called just before each provider attempt, including retries.
create function public.send_allowed(p_send uuid, p_lease timestamptz, p_email text)
returns boolean language sql stable security invoker set search_path = '' as $$
  -- NULL means defer a temporary pause. False means suppress permanently.
  select case when exists (
    select 1 from public.sends s
    join public.organizations o on o.id=s.org_id
    join public.campaigns c on c.id=s.campaign_id and c.org_id=s.org_id
    where s.id=p_send and (c.status='paused' or o.email_paused_at is not null
      or not exists(select 1 from public.app_settings where id and not email_sending_paused))
  ) then null::boolean else exists (
    select 1 from public.sends s
    join public.leads l on l.id=s.lead_id and l.org_id=s.org_id
    join public.organizations o on o.id=s.org_id
    join public.campaigns c on c.id=s.campaign_id and c.org_id=s.org_id
    join public.campaign_steps cs on cs.id=s.campaign_step_id and cs.campaign_id=c.id and cs.org_id=s.org_id
    join public.drafts d on d.id=cs.draft_id and d.org_id=s.org_id
    where s.id=p_send and s.status='queued' and s.lease_until=p_lease and p_lease>now()
      and l.email=p_email and l.email_marketing_consent and l.unsubscribed_at is null
      and l.email_bounced_at is null and l.complained_at is null
      and o.deleted_at is null and o.email_paused_at is null
      and c.deleted_at is null and c.status in ('active','completed')
      and d.status in ('approved','scheduled','sent')
      and exists(select 1 from public.app_settings where id and not email_sending_paused)
  ) end;
$$;
revoke execute on function public.send_allowed(uuid,timestamptz,text) from public, anon, authenticated;
grant execute on function public.send_allowed(uuid,timestamptz,text) to service_role;

-- One receipt and all suppression writes commit together. Do not store raw webhook bodies.
create table private.email_receipts (
  event_id text primary key,
  send_id uuid not null references public.sends(id) on delete cascade
);
create index email_receipts_send_idx on private.email_receipts(send_id);
create function public.apply_delivery_event(p_event text, p_message text, p_kind text, p_permanent boolean, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  s public.sends;
  stop_reason text;
  rescore boolean := false;
  paused boolean := false;
begin
  -- A provider identifier must map to exactly one tenant.
  if (select count(*) from public.sends where provider_message_id=p_message)>1 then
    raise exception 'Ambiguous provider message ID';
  end if;
  select * into s from public.sends where provider_message_id=p_message for update;
  if not found then return '{"handled":false}'::jsonb; end if;
  insert into private.email_receipts(event_id,send_id) values(p_event,s.id) on conflict do nothing;
  if not found then return '{"handled":true,"duplicate":true}'::jsonb; end if;

  if p_kind='email.delivered' then
    update public.sends set status='delivered', delivered_at=now()
      where id=s.id and status='sent' and delivered_at is null;
  elsif p_kind='email.opened' and s.opened_at is null and s.lead_id is not null then
    update public.sends set opened_at=now() where id=s.id;
    insert into public.lead_events(org_id,lead_id,type,payload)
      values(s.org_id,s.lead_id,'email_opened',jsonb_build_object('send_id',s.id));
    rescore := true;
  elsif p_kind='email.bounced' and s.status not in ('complained','bounced') then
    if s.lead_id is not null then
      insert into public.lead_events(org_id,lead_id,type,payload)
        values(s.org_id,s.lead_id,'bounced',jsonb_build_object('send_id',s.id,'permanent',p_permanent,'reason',left(p_reason,200)));
    end if;
    if p_permanent then
      update public.sends set status='bounced' where id=s.id;
      update public.leads set email_bounced_at=now() where id=s.lead_id and org_id=s.org_id;
      stop_reason := 'bounced';
    end if;
  elsif p_kind='email.complained' and s.status <> 'complained' then
    update public.sends set status='complained' where id=s.id;
    if s.lead_id is not null then
      update public.leads set complained_at=now(),unsubscribed_at=coalesce(unsubscribed_at,now())
        where id=s.lead_id and org_id=s.org_id;
      insert into public.lead_events(org_id,lead_id,type,payload)
        values(s.org_id,s.lead_id,'complained',jsonb_build_object('send_id',s.id));
      rescore := true;
    end if;
    stop_reason := 'complained';
    update public.organizations set email_paused_at=now(),email_paused_reason='Someone marked one of your emails as spam.'
      where id=s.org_id and email_paused_at is null;
    paused := found;
  end if;
  if stop_reason is not null then
    update public.campaign_enrollments set status='stopped',next_send_at=null,stopped_reason=stop_reason
      where org_id=s.org_id and lead_id=s.lead_id and status='active';
  end if;
  return jsonb_build_object('handled',true,'org',s.org_id,'lead',s.lead_id,'rescore',rescore,'paused',paused);
end $$;
revoke execute on function public.apply_delivery_event(text,text,text,boolean,text) from public,anon,authenticated;
grant execute on function public.apply_delivery_event(text,text,text,boolean,text) to service_role;

-- Versioned entry point prevents a newer worker advancing enrollments on an
-- older database that cannot issue leases or validate consent at send time.
create function public.claim_delivery_batch(p_limit integer, p_org_monthly_caps jsonb)
returns setof public.sends language sql security invoker set search_path = '' as $$
  select * from public.claim_due_sends(p_limit, p_org_monthly_caps);
$$;
revoke execute on function public.claim_delivery_batch(integer,jsonb) from public,anon,authenticated;
grant execute on function public.claim_delivery_batch(integer,jsonb) to service_role;


-- Serialize concurrent footer and mailbox requests and count the opt-out once.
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
  select * into v_lead from public.leads where unsubscribe_token = p_token for update;
  if v_lead.id is null then
    return jsonb_build_object('ok', false);
  end if;
  select name into v_org from public.organizations where id = v_lead.org_id;
  if v_lead.unsubscribed_at is null then
    update public.leads set unsubscribed_at = now() where id = v_lead.id;
    update public.campaign_enrollments set status = 'stopped', next_send_at = null,
           stopped_reason = 'unsubscribed'
     where lead_id = v_lead.id and org_id = v_lead.org_id and status = 'active';
    insert into public.lead_events (org_id, lead_id, type) values (v_lead.org_id, v_lead.id, 'unsubscribed');
  end if;
  return jsonb_build_object('ok', true, 'changed', v_lead.unsubscribed_at is null, 'org_name', v_org, 'org_id', v_lead.org_id, 'lead_id', v_lead.id);
end;
$$;
revoke execute on function public.unsubscribe_lead(uuid) from public, anon, authenticated;
grant execute on function public.unsubscribe_lead(uuid) to service_role;
