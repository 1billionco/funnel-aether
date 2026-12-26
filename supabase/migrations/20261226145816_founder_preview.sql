-- Founder-only hosted demo reservation. The sole trial is consumed even on failure.
create table public.founder_image_trials (
 id uuid primary key default gen_random_uuid(),
 org_id uuid not null unique references public.organizations(id) on delete cascade,
 draft_id uuid not null,
 brand_id uuid not null,
 actor uuid not null,
 expected_updated_at timestamptz not null,
 direction text not null check (char_length(btrim(direction)) between 3 and 300),
 alt_text text not null check (char_length(btrim(alt_text)) between 3 and 500),
 state text not null default 'pending' check (state in ('pending','running','attached','failed','stale')),
 reserved_at timestamptz not null default now(),
 started_at timestamptz,
 finished_at timestamptz
);
alter table public.founder_image_trials enable row level security;
revoke all on public.founder_image_trials from public,anon,authenticated,service_role;
grant select,insert,update on public.founder_image_trials to service_role;
create function private.guard_founder_image_trial() returns trigger
language plpgsql security invoker set search_path='' as $body$
begin
 if (to_jsonb(new)-array['state','started_at','finished_at'])
     is distinct from (to_jsonb(old)-array['state','started_at','finished_at'])
 or not ((old.state='pending' and new.state='running' and new.started_at is not null and new.finished_at is null)
   or (old.state='running' and new.state in ('attached','failed','stale') and new.started_at is not distinct from old.started_at and new.finished_at is not null))
 then raise exception 'Invalid founder image trial transition.' using errcode='23514'; end if;
 return new;
end
$body$;
revoke all on function private.guard_founder_image_trial() from public,anon,authenticated;
create trigger guard_founder_image_trial before update on public.founder_image_trials for each row execute function private.guard_founder_image_trial();
-- Use a separate org-scoped worker; no external API or publishing action.
create function public.dispatch_due_founder_preview_publishes(p_org uuid,p_limit integer default 25) returns integer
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
  if p_org is null or p_limit is null or p_limit < 1 or p_limit > 100 then
    raise exception 'Invalid mock worker limit.' using errcode = '22023';
  end if;
  -- Lock drafts before jobs (same order as scheduling); skip work held by
  -- another worker or a concurrent draft edit. Cancellation alone locks a job.
  for candidate in
    select q.id as job_id, q.org_id, q.draft_id from public.mock_publish_jobs q
    join public.drafts dd on dd.id = q.draft_id and dd.org_id = q.org_id and dd.brand_id = q.brand_id
    where q.org_id=p_org and q.status = 'queued' and q.scheduled_for <= clock_timestamp()
    order by q.scheduled_for,q.id limit p_limit for update of dd skip locked
  loop
    select * into j from public.mock_publish_jobs where id = candidate.job_id
      and org_id = candidate.org_id and status = 'queued' and scheduled_for <= clock_timestamp()
      for update skip locked;
    if not found then continue; end if;
    select * into d from public.drafts where id = j.draft_id and org_id = j.org_id and brand_id = j.brand_id;

    reason := null;
    perform 1 from public.organizations where id = j.org_id and deleted_at is null and is_demo=true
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
         or not private.mock_media_valid(d)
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

revoke all on function public.dispatch_due_founder_preview_publishes(uuid,integer) from public,anon,authenticated;
grant execute on function public.dispatch_due_founder_preview_publishes(uuid,integer) to service_role;
