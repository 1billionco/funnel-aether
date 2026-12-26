-- FA-MEDIA-001: local-only canonical raster assets, private bytes and immutable identity.
-- SECURITY INVOKER publishing RPCs need access to the non-exposed helper schema.
grant usage on schema private to service_role;
create table public.mock_media_assets (
 id uuid primary key default gen_random_uuid(),
 org_id uuid not null,
 draft_id uuid not null,
 brand_id uuid not null,
 png bytea not null check (octet_length(png) between 45 and 524288),
 digest text generated always as (encode(sha256(png),'hex')) stored,
 width integer not null check (width between 1 and 2048),
 height integer not null check (height between 1 and 2048),
 alt_text text not null check (char_length(btrim(alt_text)) between 1 and 500),
 created_at timestamptz not null default now(),
 check (substring(png from 1 for 8) = decode('89504e470d0a1a0a','hex')),
 check (substring(png from 13 for 4) = decode('49484452','hex')),
 check ((get_byte(png,16)*16777216::bigint+get_byte(png,17)*65536+get_byte(png,18)*256+get_byte(png,19))=width),
 check ((get_byte(png,20)*16777216::bigint+get_byte(png,21)*65536+get_byte(png,22)*256+get_byte(png,23))=height),
 foreign key (org_id,draft_id,brand_id) references public.drafts(org_id,id,brand_id) on delete cascade
);
alter table public.mock_media_assets enable row level security;
revoke all on public.mock_media_assets from public,anon,authenticated,service_role;
grant select,insert on public.mock_media_assets to service_role;

create function private.mock_media_ref(m public.mock_media_assets) returns jsonb
language sql immutable security invoker set search_path='' as $$
 select jsonb_build_object('id',m.id,'digest',m.digest,'alt',m.alt_text,'width',m.width,'height',m.height)
$$;
revoke all on function private.mock_media_ref(public.mock_media_assets) from public,anon,authenticated;
grant execute on function private.mock_media_ref(public.mock_media_assets) to service_role;

-- A snapshot without an attachment remains supported. Any reserved field must
-- match the authoritative same-draft immutable row exactly, not caller URLs.
create function private.mock_media_valid(d public.drafts) returns boolean
language sql stable security invoker set search_path='' as $$
 select case when not (d.metadata ? 'mock_media') then true else exists (
   select 1 from public.mock_media_assets m where m.org_id=d.org_id
   and m.draft_id=d.id and m.brand_id=d.brand_id
   and private.mock_media_ref(m)=d.metadata->'mock_media'
 ) end
$$;
revoke all on function private.mock_media_valid(public.drafts) from public,anon,authenticated;
grant execute on function private.mock_media_valid(public.drafts) to service_role;

-- Reject stale metadata-spread writes from ordinary review/generation
-- paths. Only the scoped, locked media RPC may change this reserved key.
create function private.guard_mock_media_draft() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
 if tg_op='INSERT' then
   if new.metadata?'mock_media' then raise exception 'Reserved media field.' using errcode='23514'; end if;
   return new;
 end if;
 if old.metadata->'mock_media' is distinct from new.metadata->'mock_media'
   and current_setting('aether.mock_media_edit',true) is distinct from new.id::text then
   raise exception 'Media changed; use the reviewed attachment action.' using errcode='23514';
 end if;
 if new.status='approved' and new.metadata?'mock_media'
   and (old.status is distinct from new.status or old.approved_by is distinct from new.approved_by or old.approved_at is distinct from new.approved_at)
   and current_setting('aether.mock_media_approval',true) is distinct from new.id::text then
   raise exception 'Media approval requires the reviewed attachment action.' using errcode='23514';
 end if;
 return new;
end $$;
revoke all on function private.guard_mock_media_draft() from public,anon,authenticated;
create trigger guard_mock_media_draft before insert or update on public.drafts
 for each row execute function private.guard_mock_media_draft();

-- All attachment changes are human edits. Lock draft first, check membership,
-- update metadata+status+version+audit atomically. Existing jobs retain old
-- snapshots and consequently block on dispatch. No direct client access.
create function public.set_mock_media(p_org uuid,p_draft uuid,p_actor uuid,
 p_expected_updated_at timestamptz,p_png text,p_width integer,p_height integer,p_alt text)
 returns boolean language plpgsql security invoker set search_path='' as $$
declare d public.drafts%rowtype; m public.mock_media_assets%rowtype; meta jsonb;
begin
 select * into d from public.drafts where org_id=p_org and id=p_draft for update;
 if not found or d.updated_at is distinct from p_expected_updated_at
   or d.type<>'social_post' or d.channel not in ('linkedin','facebook')
   or d.status not in ('pending','partial','rejected','approved','scheduled')
   or d.posted_at is not null or d.sent_at is not null then return false; end if;
 perform 1 from public.organizations where id=p_org and deleted_at is null and status='active'
   and plan in ('growth','advanced') for share;
 if not found then return false; end if;
 perform 1 from public.memberships where org_id=p_org and user_id=p_actor and role in ('owner','editor') for share;
 if not found then return false; end if;
 perform 1 from public.brands where org_id=p_org and id=d.brand_id and deleted_at is null for share;
 if not found then return false; end if;
 meta:=d.metadata-'mock_media';
 if p_png is not null then
   if char_length(p_png)>699052 or char_length(p_png)<60 or p_alt is null or char_length(btrim(p_alt)) not between 1 and 500 then
     return false;
   end if;
   -- Explicit cap limits disk use even with repeated replacements.
   if (select count(*) from public.mock_media_assets where org_id=p_org and draft_id=p_draft)>=10 then
     return false;
   end if;
   insert into public.mock_media_assets(org_id,draft_id,brand_id,png,width,height,alt_text)
   values(p_org,d.id,d.brand_id,decode(p_png,'base64'),p_width,p_height,btrim(p_alt)) returning * into m;
   meta:=meta||jsonb_build_object('mock_media',private.mock_media_ref(m));
 elsif not (d.metadata?'mock_media') then return false;
 end if;
 perform set_config('aether.mock_media_edit',d.id::text,true);
 update public.drafts set metadata=meta,status='pending',approved_by=null,approved_at=null,
 scheduled_for=null,rejected_reason=null where id=d.id and org_id=p_org;
 perform set_config('aether.mock_media_edit','',true);
 insert into public.draft_versions(org_id,draft_id,version,body,metadata,source,created_by)
 values(p_org,d.id,coalesce((select max(version) from public.draft_versions where org_id=p_org and draft_id=d.id),0)+1,
 d.body,meta,'human_edit',p_actor);
 insert into public.approval_events(org_id,draft_id,actor,action,note) values(p_org,d.id,p_actor,'edit','Mock media changed');
 return true;
end $$;
revoke all on function public.set_mock_media(uuid,uuid,uuid,timestamptz,text,integer,integer,text) from public,anon,authenticated;
grant execute on function public.set_mock_media(uuid,uuid,uuid,timestamptz,text,integer,integer,text) to service_role;

-- Media-bearing drafts use a distinct atomic approval: the human must have
-- reviewed the exact visible revision, text and immutable image identity.
create function public.approve_mock_media(p_org uuid,p_draft uuid,p_actor uuid,
 p_expected_updated_at timestamptz,p_title text,p_body text,p_metadata jsonb)
 returns boolean language plpgsql security invoker set search_path='' as $$
declare d public.drafts%rowtype;
begin
 select * into d from public.drafts where org_id=p_org and id=p_draft for update;
 if not found or d.updated_at is distinct from p_expected_updated_at
   or d.status not in ('pending','partial') or d.type<>'social_post'
   or d.channel not in ('linkedin','facebook') or d.sent_at is not null or d.posted_at is not null
   or d.title is distinct from p_title or d.body is distinct from p_body
   or d.metadata is distinct from p_metadata or not (d.metadata?'mock_media')
   or not private.mock_media_valid(d) then return false; end if;
 perform 1 from public.organizations where id=p_org and deleted_at is null and status='active'
   and plan in ('growth','advanced') for share;
 if not found then return false; end if;
 perform 1 from public.memberships where org_id=p_org and user_id=p_actor and role in ('owner','editor','reviewer') for share;
 if not found then return false; end if;
 perform 1 from public.brands where org_id=p_org and id=d.brand_id and deleted_at is null for share;
 if not found then return false; end if;
 perform set_config('aether.mock_media_approval',d.id::text,true);
 update public.drafts set status='approved',approved_by=p_actor,approved_at=clock_timestamp(),error=null
 where id=d.id and org_id=p_org;
 perform set_config('aether.mock_media_approval','',true);
 insert into public.approval_events(org_id,draft_id,actor,action,note) values(p_org,d.id,p_actor,'approve','Exact mock image reviewed');
 return true;
end $$;
revoke all on function public.approve_mock_media(uuid,uuid,uuid,timestamptz,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.approve_mock_media(uuid,uuid,uuid,timestamptz,text,text,jsonb) to service_role;

create function public.read_mock_media(p_org uuid,p_actor uuid,p_draft uuid,p_asset uuid,p_digest text)
 returns text language sql stable security invoker set search_path='' as $$
 select encode(m.png,'base64') from public.mock_media_assets m
 join public.drafts d on d.id=m.draft_id and d.org_id=m.org_id and d.brand_id=m.brand_id
 join public.organizations o on o.id=m.org_id and o.deleted_at is null and o.status='active' and o.plan in ('growth','advanced')
 join public.brands b on b.id=m.brand_id and b.org_id=m.org_id and b.deleted_at is null
 where m.id=p_asset and m.draft_id=p_draft and m.org_id=p_org and m.digest=p_digest
 and d.metadata->'mock_media'=private.mock_media_ref(m)
 and exists(select 1 from public.memberships where org_id=p_org and user_id=p_actor)
$$;
revoke all on function public.read_mock_media(uuid,uuid,uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.read_mock_media(uuid,uuid,uuid,uuid,text) to service_role;

create or replace function public.schedule_mock_publish(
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
     or not private.mock_media_valid(d)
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


create or replace function public.dispatch_due_mock_publishes(p_limit integer default 25) returns integer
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
revoke all on function public.dispatch_due_mock_publishes(integer) from public, anon, authenticated;
grant execute on function public.dispatch_due_mock_publishes(integer) to service_role;
