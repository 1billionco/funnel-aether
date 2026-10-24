-- M4: hosted lead forms, leads with stored consent and scores, lead timeline.
--
-- Same pattern as drafts (D-031): members read under RLS; every write goes
-- through the server (service role, scoped with withOrg) after an app-level
-- role check. Consent records (text + timestamp) can only be set by the form,
-- an import confirmation or an unsubscribe, never edited by hand.

create type public.lead_source as enum ('form', 'manual', 'import');
create type public.score_band as enum ('hot', 'warm', 'cold');
create type public.lead_status as enum ('new', 'contacted', 'qualified', 'customer', 'lost');
create type public.lead_event_type as enum (
  'created', 'form_submitted', 'imported', 'email_sent', 'email_opened', 'clicked', 'replied',
  'status_change', 'note', 'unsubscribed', 'bounced', 'complained', 'consent_given');

-- ---------------------------------------------------------------- forms
create table public.forms (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  brand_id uuid not null references public.brands (id) on delete cascade,
  slug text not null unique check (slug ~ '^[a-z0-9](?:[a-z0-9-]{2,58}[a-z0-9])$'),
  title text not null check (char_length(btrim(title)) between 1 and 120),
  intro text check (char_length(intro) <= 600),
  -- Which optional fields to show: off | optional | required. Name is always asked.
  fields jsonb not null default
    '{"email": "required", "phone": "optional", "company": "off", "message": "optional"}'::jsonb,
  consent_text text not null check (char_length(consent_text) between 10 and 600),
  whatsapp_opt_in_text text check (char_length(whatsapp_opt_in_text) <= 300),
  thank_you text check (char_length(thank_you) <= 600),
  whatsapp_number text check (char_length(whatsapp_number) <= 32),
  accent text not null default '#0F766E' check (accent ~ '^#[0-9a-fA-F]{6}$'),
  is_active boolean not null default true,
  submissions_count integer not null default 0,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index forms_org_idx on public.forms (org_id, created_at desc);
create trigger forms_touch before update on public.forms
  for each row execute function private.touch_updated_at();

-- ---------------------------------------------------------------- leads
create table public.leads (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  form_id uuid references public.forms (id) on delete set null,
  source public.lead_source not null,
  name text check (char_length(name) <= 120),
  email text check (char_length(email) <= 254),
  phone text check (char_length(phone) <= 32),
  company text check (char_length(company) <= 160),
  message text check (char_length(message) <= 2000),
  notes text check (char_length(notes) <= 4000),
  whatsapp_opt_in boolean not null default false,
  email_marketing_consent boolean not null default false,
  consent_text text check (char_length(consent_text) <= 1000),
  consent_at timestamptz,
  source_ip_hash text,
  utm jsonb not null default '{}'::jsonb,
  score integer not null default 0 check (score between 0 and 100),
  score_band public.score_band not null default 'cold',
  score_reasons jsonb not null default '[]'::jsonb,
  status public.lead_status not null default 'new',
  unsubscribed_at timestamptz,
  last_activity_at timestamptz not null default now(),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint lead_has_contact check (
    coalesce(btrim(email), '') <> '' or coalesce(btrim(phone), '') <> ''),
  constraint consent_is_recorded check (
    not email_marketing_consent or (consent_text is not null and consent_at is not null))
);
create unique index leads_org_email_key on public.leads (org_id, lower(email)) where email is not null;
create index leads_org_created_idx on public.leads (org_id, created_at desc);
create index leads_org_score_idx on public.leads (org_id, score desc);
create trigger leads_touch before update on public.leads
  for each row execute function private.touch_updated_at();

create table public.lead_events (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  lead_id uuid not null references public.leads (id) on delete cascade,
  type public.lead_event_type not null,
  payload jsonb not null default '{}'::jsonb,
  actor uuid references auth.users (id) on delete set null,
  at timestamptz not null default now()
);
create index lead_events_lead_idx on public.lead_events (lead_id, at desc);
create index lead_events_org_idx on public.lead_events (org_id, at desc);

-- ---------------------------------------------------------------- RLS
alter table public.forms enable row level security;
alter table public.leads enable row level security;
alter table public.lead_events enable row level security;

create policy forms_select on public.forms for select to authenticated
  using (private.is_org_member(org_id));
create policy leads_select on public.leads for select to authenticated
  using (private.is_org_member(org_id));
create policy lead_events_select on public.lead_events for select to authenticated
  using (private.is_org_member(org_id));

revoke insert, update, delete on public.forms, public.leads, public.lead_events
  from authenticated, anon;
revoke all on public.forms, public.leads, public.lead_events from anon;

-- ---------------------------------------------------------------- capture
-- Adds a lead, or merges into the existing one with the same email. Enforces the
-- plan's contact limit atomically (the org row is locked, so concurrent
-- submissions can't overshoot it). Consent only ever moves forwards here:
-- a resubmission can give consent but never silently withdraw it.
create or replace function public.capture_lead(
  p_org uuid,
  p_contact_limit integer,
  p_source public.lead_source,
  p_form uuid,
  p_name text,
  p_email text,
  p_phone text,
  p_company text,
  p_message text,
  p_whatsapp_opt_in boolean,
  p_email_consent boolean,
  p_consent_text text,
  p_ip_hash text,
  p_utm jsonb,
  p_actor uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := nullif(lower(btrim(coalesce(p_email, ''))), '');
  v_lead public.leads;
  v_count integer;
  v_event public.lead_event_type :=
    case p_source when 'form' then 'form_submitted' when 'import' then 'imported' else 'created' end;
begin
  perform 1 from public.organizations where id = p_org for update;

  if v_email is not null then
    select * into v_lead from public.leads where org_id = p_org and lower(email) = v_email;
  end if;

  if v_lead.id is not null then
    update public.leads set
      name = coalesce(nullif(btrim(p_name), ''), name),
      phone = coalesce(nullif(btrim(p_phone), ''), phone),
      company = coalesce(nullif(btrim(p_company), ''), company),
      message = coalesce(nullif(btrim(p_message), ''), message),
      form_id = coalesce(p_form, form_id),
      whatsapp_opt_in = whatsapp_opt_in or coalesce(p_whatsapp_opt_in, false),
      email_marketing_consent = email_marketing_consent or coalesce(p_email_consent, false),
      consent_text = case when p_email_consent then p_consent_text else consent_text end,
      consent_at = case when p_email_consent then now() else consent_at end,
      unsubscribed_at = case when p_email_consent then null else unsubscribed_at end,
      last_activity_at = now()
    where id = v_lead.id
    returning * into v_lead;
    insert into public.lead_events (org_id, lead_id, type, payload, actor)
    values (p_org, v_lead.id, v_event,
            jsonb_build_object('form_id', p_form, 'resubmission', true, 'consent', coalesce(p_email_consent, false)),
            p_actor);
    if p_form is not null then
      update public.forms set submissions_count = submissions_count + 1 where id = p_form and org_id = p_org;
    end if;
    return jsonb_build_object('ok', true, 'created', false, 'lead_id', v_lead.id);
  end if;

  select count(*) into v_count from public.leads where org_id = p_org;
  if v_count >= p_contact_limit then
    return jsonb_build_object('ok', false, 'reason', 'contact_limit', 'count', v_count);
  end if;

  insert into public.leads (
    org_id, form_id, source, name, email, phone, company, message, whatsapp_opt_in,
    email_marketing_consent, consent_text, consent_at, source_ip_hash, utm, created_by)
  values (
    p_org, p_form, p_source, nullif(btrim(p_name), ''), v_email, nullif(btrim(p_phone), ''),
    nullif(btrim(p_company), ''), nullif(btrim(p_message), ''), coalesce(p_whatsapp_opt_in, false),
    coalesce(p_email_consent, false),
    case when p_email_consent then p_consent_text end,
    case when p_email_consent then now() end,
    p_ip_hash, coalesce(p_utm, '{}'::jsonb), p_actor)
  returning * into v_lead;

  insert into public.lead_events (org_id, lead_id, type, payload, actor)
  values (p_org, v_lead.id, v_event,
          jsonb_build_object('form_id', p_form, 'consent', coalesce(p_email_consent, false)), p_actor);
  if p_form is not null then
    update public.forms set submissions_count = submissions_count + 1 where id = p_form and org_id = p_org;
  end if;
  return jsonb_build_object('ok', true, 'created', true, 'lead_id', v_lead.id);
end;
$$;
revoke execute on function public.capture_lead(
  uuid, integer, public.lead_source, uuid, text, text, text, text, text, boolean, boolean, text, text, jsonb, uuid)
  from public, anon, authenticated;
grant execute on function public.capture_lead(
  uuid, integer, public.lead_source, uuid, text, text, text, text, text, boolean, boolean, text, text, jsonb, uuid)
  to service_role;

-- Bulk import (CSV): the same rules as capture_lead, one transaction for the batch.
-- Imported consent is only true when the owner confirmed it for the whole list.
create or replace function public.import_leads(
  p_org uuid,
  p_contact_limit integer,
  p_rows jsonb,
  p_email_consent boolean,
  p_consent_text text,
  p_actor uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  r jsonb;
  v jsonb;
  v_created integer := 0;
  v_updated integer := 0;
  v_limited integer := 0;
  v_ids uuid[] := '{}';
begin
  for r in select * from jsonb_array_elements(p_rows) loop
    v := public.capture_lead(
      p_org, p_contact_limit, 'import', null, r->>'name', r->>'email', r->>'phone',
      r->>'company', null, false, p_email_consent, p_consent_text, null, '{}'::jsonb, p_actor);
    if (v->>'ok')::boolean then
      v_ids := v_ids || (v->>'lead_id')::uuid;
      if (v->>'created')::boolean then v_created := v_created + 1; else v_updated := v_updated + 1; end if;
      if nullif(btrim(r->>'notes'), '') is not null then
        update public.leads set notes = coalesce(notes, left(r->>'notes', 4000))
         where id = (v->>'lead_id')::uuid and org_id = p_org;
      end if;
    else
      v_limited := v_limited + 1;
    end if;
  end loop;
  return jsonb_build_object('created', v_created, 'updated', v_updated, 'limited', v_limited,
                            'lead_ids', to_jsonb(v_ids));
end;
$$;
revoke execute on function public.import_leads(uuid, integer, jsonb, boolean, text, uuid)
  from public, anon, authenticated;
grant execute on function public.import_leads(uuid, integer, jsonb, boolean, text, uuid) to service_role;

-- Writes many recomputed scores in one statement.
create or replace function public.set_lead_scores(p_org uuid, p_scores jsonb)
returns integer
language sql
security definer
set search_path = ''
as $$
  with s as (
    select (x->>'id')::uuid as id, (x->>'score')::integer as score,
           (x->>'band')::public.score_band as band, x->'reasons' as reasons
    from jsonb_array_elements(p_scores) x
  ), u as (
    update public.leads l
       set score = s.score, score_band = s.band, score_reasons = coalesce(s.reasons, '[]'::jsonb)
      from s
     where l.id = s.id and l.org_id = p_org
    returning 1
  )
  select count(*)::integer from u;
$$;
revoke execute on function public.set_lead_scores(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.set_lead_scores(uuid, jsonb) to service_role;

-- ---------------------------------------------------------------- CSV imports
-- Private bucket: the browser uploads with a signed URL; a background job
-- reads it, imports the rows and deletes the file.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('lead-imports', 'lead-imports', false, 5242880,
        array['text/csv', 'text/plain', 'application/vnd.ms-excel'])
on conflict (id) do nothing;
