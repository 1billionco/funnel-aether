-- FA-PUB-001: local-only simulated publishing. This migration contains no external
-- provider, network call, credentials, or mutation of existing draft/posted status.
-- The application and local worker are independently gated by a loopback-only flag.

-- Composite references protect new records even against a service-role caller
-- accidentally mixing tenants. No existing draft or brand rows are modified.
alter table public.brands add constraint brands_publishing_org_id_key unique (org_id, id);
alter table public.drafts add constraint drafts_publishing_identity_key unique (org_id, id, brand_id);

create table public.mock_publish_jobs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  draft_id uuid not null,
  brand_id uuid not null,
  channel text not null check (channel in ('linkedin', 'facebook')),
  destination text generated always as ('mock:' || channel) stored,
  scheduled_for timestamptz not null check (isfinite(scheduled_for)),
  draft_updated_at timestamptz not null,
  draft_approved_at timestamptz not null,
  draft_approved_by uuid not null,
  approval_event_id bigint not null,
  approved_version integer,
  approved_by uuid not null, -- identity snapshot, not a live FK (revocation is checked at delivery)
  approved_at timestamptz not null default now(),
  snapshot jsonb not null check (jsonb_typeof(snapshot) = 'object'),
  draft_label text generated always as (
    left(coalesce(nullif(btrim(snapshot->>'title'),''), snapshot->>'body'), 100)
  ) stored,
  status text not null default 'queued' check (status in ('queued', 'delivered_mock', 'blocked', 'cancelled')),
  receipt text unique,
  delivered_at timestamptz,
  cancelled_by uuid,
  cancelled_at timestamptz,
  blocked_reason text check (blocked_reason in ('approval_changed', 'permission_changed', 'org_inactive', 'brand_inactive')),
  check ((status = 'delivered_mock') = (receipt is not null and delivered_at is not null)),
  check ((receipt is null) = (delivered_at is null)),
  check ((status = 'cancelled') = (cancelled_by is not null and cancelled_at is not null)),
  check ((cancelled_by is null) = (cancelled_at is null)),
  check ((status = 'blocked') = (blocked_reason is not null)),
  foreign key (org_id, draft_id, brand_id) references public.drafts (org_id, id, brand_id) on delete cascade,
  foreign key (org_id, brand_id) references public.brands (org_id, id) on delete cascade
);

-- One outstanding delivery per draft; successful delivery cannot be repeated for
-- that same approval. Cancelled/blocked schedules are history, not reusable jobs.
create unique index mock_publish_jobs_queued_idx on public.mock_publish_jobs (org_id, draft_id)
  where status = 'queued';
create unique index mock_publish_jobs_delivered_once_idx
  on public.mock_publish_jobs (org_id, draft_id, approval_event_id)
  where status in ('queued', 'delivered_mock');
create index mock_publish_jobs_due_idx on public.mock_publish_jobs (scheduled_for, id) where status = 'queued';
create index mock_publish_jobs_org_idx on public.mock_publish_jobs (org_id, scheduled_for desc);

alter table public.mock_publish_jobs enable row level security;
revoke all on public.mock_publish_jobs from public, anon, authenticated, service_role;
grant select on public.mock_publish_jobs to authenticated;
grant select, insert, update on public.mock_publish_jobs to service_role;
create policy mock_publish_jobs_member_read on public.mock_publish_jobs for select to authenticated
  using (
    private.is_org_member(org_id)
    and exists (select 1 from public.organizations o where o.id = org_id and o.deleted_at is null)
  );

-- Prevent accidental mutation of the exact authorised envelope, even by a
-- service-role UPDATE. Transitions are one-way and terminal rows are immutable.
create function private.guard_mock_publish_job() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if old.status <> 'queued' or new.status not in ('delivered_mock', 'blocked', 'cancelled')
     or (to_jsonb(new) - array['status','receipt','delivered_at','cancelled_by','cancelled_at','blocked_reason','destination','draft_label'])
        is distinct from
        (to_jsonb(old) - array['status','receipt','delivered_at','cancelled_by','cancelled_at','blocked_reason','destination','draft_label'])
  then raise exception 'Invalid mock publishing transition.' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_mock_publish_job() from public, anon, authenticated;
create trigger mock_publish_job_guard before update on public.mock_publish_jobs
  for each row execute function private.guard_mock_publish_job();

-- A service-role server action passes the verified user ID and tenant ID; these
-- are never accepted from the browser. Row locks establish a single ordering:
-- draft first, job second. Membership and org rows are locked against revocation.
create function public.schedule_mock_publish(
  p_org uuid, p_draft uuid, p_actor uuid, p_when timestamptz,
  p_expected_updated_at timestamptz, p_channel text, p_title text,
  p_body text, p_metadata jsonb
) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  d public.drafts%rowtype;
  a public.approval_events%rowtype;
  v integer;
  job uuid;
begin
  if p_when is null or not isfinite(p_when) or p_when <= clock_timestamp()
     or p_when > clock_timestamp() + interval '90 days'
     or p_expected_updated_at is null or p_body is null or p_metadata is null
     or p_channel not in ('linkedin', 'facebook') then
    raise exception 'Invalid mock publishing request.' using errcode = '22023';
  end if;

  select * into d from public.drafts where id = p_draft and org_id = p_org for update;
  if not found then raise exception 'Draft unavailable.' using errcode = '42501'; end if;

  -- Lock active organization and both decision-making memberships so a
  -- concurrent role removal cannot interleave between check and commit.
  perform 1 from public.organizations o where o.id = p_org and o.deleted_at is null
    and o.status = 'active' and o.plan in ('growth', 'advanced') for share;
  if not found then raise exception 'Mock publishing unavailable.' using errcode = '42501'; end if;
  perform 1 from public.memberships where org_id = p_org and user_id = p_actor
    and role in ('owner','editor','reviewer') for share;
  if not found then raise exception 'Mock publishing unavailable.' using errcode = '42501'; end if;

  if d.status not in ('approved', 'scheduled') or d.type <> 'social_post'
     or d.approved_at is null or d.approved_by is null or d.posted_at is not null
     or d.sent_at is not null or d.channel is distinct from p_channel
     or d.channel not in ('linkedin','facebook') or btrim(d.body) = ''
     or d.updated_at is distinct from p_expected_updated_at
     or d.title is distinct from p_title or d.body is distinct from p_body
     or d.metadata is distinct from p_metadata
  then raise exception 'Draft changed or no longer approved.' using errcode = '22023'; end if;

  perform 1 from public.memberships where org_id = p_org and user_id = d.approved_by
    and role in ('owner','editor','reviewer') for share;
  if not found then raise exception 'Draft approval unavailable.' using errcode = '42501'; end if;

  perform 1 from public.brands where id = d.brand_id and org_id = p_org and deleted_at is null for share;
  if not found then raise exception 'Draft brand unavailable.' using errcode = '42501'; end if;

  -- The last material review decision must actually be an approval.
  select * into a from public.approval_events where org_id = p_org and draft_id = d.id
    and action in ('approve','edit','reject','regenerate','undo','archive','post','send')
    order by id desc limit 1;
  if not found or a.action <> 'approve' or a.actor is distinct from d.approved_by then
    raise exception 'Draft approval unavailable.' using errcode = '22023';
  end if;
  select max(version) into v from public.draft_versions where org_id = p_org and draft_id = d.id;

  insert into public.mock_publish_jobs (org_id,draft_id,brand_id,channel,scheduled_for,
    draft_updated_at,draft_approved_at,draft_approved_by,approval_event_id,approved_version,
    approved_by,snapshot)
  values (p_org,d.id,d.brand_id,d.channel,p_when,d.updated_at,d.approved_at,d.approved_by,a.id,v,p_actor,
    jsonb_build_object('title',d.title,'body',d.body,'metadata',d.metadata))
  returning id into job;
  insert into public.events (org_id,user_id,name,props) values
    (p_org,p_actor,'mock_publish_scheduled',jsonb_build_object('job_id',job,'channel',d.channel,'is_mock',true));
  return job;
end;
$$;
revoke all on function public.schedule_mock_publish(uuid,uuid,uuid,timestamptz,timestamptz,text,text,text,jsonb) from public, anon, authenticated;
grant execute on function public.schedule_mock_publish(uuid,uuid,uuid,timestamptz,timestamptz,text,text,text,jsonb) to service_role;

create function public.cancel_mock_publish(p_org uuid, p_job uuid, p_actor uuid) returns boolean
language plpgsql security invoker set search_path = '' as $$
begin
  perform 1 from public.organizations where id = p_org and deleted_at is null for share;
  if not found then return false; end if;
  perform 1 from public.memberships where org_id = p_org and user_id = p_actor
    and role in ('owner','editor','reviewer') for share;
  if not found then return false; end if;
  update public.mock_publish_jobs set status = 'cancelled', cancelled_at = clock_timestamp(), cancelled_by = p_actor
    where id = p_job and org_id = p_org and status = 'queued';
  if not found then return false; end if;
  insert into public.events (org_id,user_id,name,props) values
    (p_org,p_actor,'mock_publish_cancelled',jsonb_build_object('job_id',p_job,'is_mock',true));
  return true;
end;
$$;
revoke all on function public.cancel_mock_publish(uuid,uuid,uuid) from public, anon, authenticated;
grant execute on function public.cancel_mock_publish(uuid,uuid,uuid) to service_role;

-- Mock delivery is deliberately a single database transaction: no claim can
-- escape without its receipt, and rollback means no receipt was issued. No
-- network/fetch or provider credentials. Workers can overlap safely.
create function public.dispatch_due_mock_publishes(p_limit integer default 25) returns integer
language plpgsql security invoker set search_path = '' as $$
declare
  candidate record;
  d public.drafts%rowtype;
  j public.mock_publish_jobs%rowtype;
  a public.approval_events%rowtype;
  v integer;
  reason text;
  processed integer := 0;
begin
  if p_limit is null or p_limit < 1 or p_limit > 100 then
    raise exception 'Invalid mock worker limit.' using errcode = '22023';
  end if;
  -- Lock drafts before jobs (same order as scheduling); skip work held by
  -- another worker or a concurrent draft edit. Cancellation alone locks a job.
  for candidate in
    select q.id as job_id, q.org_id, q.draft_id from public.mock_publish_jobs q
    join public.drafts dd on dd.id = q.draft_id and dd.org_id = q.org_id and dd.brand_id = q.brand_id
    where q.status = 'queued' and q.scheduled_for <= clock_timestamp()
    order by q.scheduled_for,q.id limit p_limit for update of dd skip locked
  loop
    select * into j from public.mock_publish_jobs where id = candidate.job_id
      and org_id = candidate.org_id and status = 'queued' and scheduled_for <= clock_timestamp()
      for update skip locked;
    if not found then continue; end if;
    select * into d from public.drafts where id = j.draft_id and org_id = j.org_id and brand_id = j.brand_id;

    reason := null;
    perform 1 from public.organizations where id = j.org_id and deleted_at is null
      and status = 'active' and plan in ('growth','advanced') for share;
    if not found then reason := 'org_inactive'; end if;
    if reason is null then
      perform 1 from public.memberships where org_id = j.org_id and user_id = j.approved_by
        and role in ('owner','editor','reviewer') for share;
      if not found then reason := 'permission_changed'; end if;
    end if;
    if reason is null then
      perform 1 from public.memberships where org_id = j.org_id and user_id = j.draft_approved_by
        and role in ('owner','editor','reviewer') for share;
      if not found then reason := 'permission_changed'; end if;
    end if;

    if reason is null then
      perform 1 from public.brands where id = j.brand_id and org_id = j.org_id and deleted_at is null for share;
      if not found then reason := 'brand_inactive'; end if;
    end if;
    if reason is null then
      select * into a from public.approval_events where org_id = j.org_id and draft_id = j.draft_id
        and action in ('approve','edit','reject','regenerate','undo','archive','post','send')
        order by id desc limit 1;
      select max(version) into v from public.draft_versions where org_id = j.org_id and draft_id = j.draft_id;
      if d.id is null or d.status not in ('approved','scheduled') or d.type <> 'social_post'
         or d.channel is distinct from j.channel or d.posted_at is not null or d.sent_at is not null
         or d.updated_at is distinct from j.draft_updated_at
         or d.approved_at is distinct from j.draft_approved_at
         or d.approved_by is distinct from j.draft_approved_by
         or a.id is distinct from j.approval_event_id or a.action is distinct from 'approve'
         or a.actor is distinct from j.draft_approved_by
         or v is distinct from j.approved_version
         or jsonb_build_object('title',d.title,'body',d.body,'metadata',d.metadata) is distinct from j.snapshot
      then reason := 'approval_changed'; end if;
    end if;
    if reason is not null then
      update public.mock_publish_jobs set status = 'blocked', blocked_reason = reason where id = j.id and org_id = j.org_id;
      insert into public.events (org_id,name,props) values
        (j.org_id,'mock_publish_blocked',jsonb_build_object('job_id',j.id,'reason',reason,'is_mock',true));
    else
      update public.mock_publish_jobs set status = 'delivered_mock', receipt = 'mock:' || j.id::text,
        delivered_at = clock_timestamp() where id = j.id and org_id = j.org_id;
      insert into public.events (org_id,name,props) values
        (j.org_id,'mock_publish_delivered',jsonb_build_object('job_id',j.id,'channel',j.channel,'is_mock',true));
    end if;
    processed := processed + 1;
  end loop;
  return processed;
end;
$$;
revoke all on function public.dispatch_due_mock_publishes(integer) from public, anon, authenticated;
grant execute on function public.dispatch_due_mock_publishes(integer) to service_role;
