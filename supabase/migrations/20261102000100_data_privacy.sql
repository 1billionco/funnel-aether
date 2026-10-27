-- Self-serve data rights (spec §7.4 #9, §9): delete an organisation with a
-- 30-day grace period. Export is read-only through RLS, so it needs no SQL.

-- When a deleted organisation is permanently removed (by the daily purge job).
alter table public.organizations add column purge_after timestamptz;
create index organizations_purge_idx on public.organizations (purge_after) where deleted_at is not null;

-- The owner asks to delete the business. It disappears at once (every query
-- filters deleted_at, the campaign sender skips it, public forms close) and is
-- purged after 30 days unless restored. Refused while a paid plan is live, so
-- nobody keeps paying for a deleted business.
create or replace function public.request_org_deletion(p_org uuid, p_confirm text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org public.organizations;
begin
  if auth.uid() is null or not private.has_org_role(p_org, '{owner}') then
    raise exception 'not_owner' using errcode = '42501';
  end if;
  select * into v_org from public.organizations where id = p_org and deleted_at is null for update;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  if lower(btrim(coalesce(p_confirm, ''))) <> lower(btrim(v_org.name)) then
    return jsonb_build_object('ok', false, 'reason', 'name_mismatch');
  end if;
  if exists (select 1 from public.subscriptions
              where org_id = p_org and status in ('active', 'past_due', 'non_renewing')) then
    return jsonb_build_object('ok', false, 'reason', 'has_subscription');
  end if;
  update public.organizations
     set deleted_at = now(), purge_after = now() + interval '30 days'
   where id = p_org;
  insert into public.admin_audit (actor, action, payload)
  values (auth.uid(), 'org_deletion_requested', jsonb_build_object('org_id', p_org, 'name', v_org.name));
  return jsonb_build_object('ok', true, 'purge_after', now() + interval '30 days');
end;
$$;
revoke execute on function public.request_org_deletion(uuid, text) from public, anon;
grant execute on function public.request_org_deletion(uuid, text) to authenticated;
