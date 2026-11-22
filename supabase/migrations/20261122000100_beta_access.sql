-- Free beta access (December validation): an invite code can give a paid plan
-- for free until a date. Nobody is charged; the plan ends automatically and the
-- business moves to Free, keeping everything it made.

alter table public.beta_invites
  add column grants_plan public.plan_id check (grants_plan is null or grants_plan <> 'free'),
  add column grant_until timestamptz,
  add constraint beta_invites_grant_has_end check (grants_plan is null or grant_until is not null);

-- When a business's free beta plan ends (null = not on a beta plan).
alter table public.organizations add column beta_plan_until timestamptz;
create index organizations_beta_until_idx on public.organizations (beta_plan_until)
  where beta_plan_until is not null;

-- Gives a free plan until a date. Unlike a paid plan change, it doesn't lock the
-- market: that happens only on a real first payment (spec §5).
create or replace function public.grant_beta_plan(
  p_org uuid,
  p_plan public.plan_id,
  p_allowance integer,
  p_until timestamptz
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_plan = 'free' or p_until <= now() or p_allowance < 0 then
    raise exception 'bad_grant' using errcode = '22023';
  end if;
  perform 1 from public.organizations where id = p_org for update;
  if not found then raise exception 'org_not_found' using errcode = 'P0002'; end if;
  update public.organizations
     set plan = p_plan,
         beta_plan_until = p_until,
         plan_period_start = now(),
         plan_period_end = now() + interval '1 month',
         credits_granted_for = null
   where id = p_org;
  return private.apply_period_grant(p_org, p_allowance);
end;
$$;

-- Ends a free beta plan that has run out, unless the business now pays (then the
-- beta marker is just cleared). Returns true when it moved the business to Free.
create or replace function public.end_beta_plan(p_org uuid, p_free_allowance integer)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org public.organizations;
begin
  select * into v_org from public.organizations where id = p_org for update;
  if not found or v_org.beta_plan_until is null or v_org.beta_plan_until > now() then
    return false;
  end if;
  if exists (select 1 from public.subscriptions
              where org_id = p_org and status in ('active', 'past_due', 'non_renewing')) then
    update public.organizations set beta_plan_until = null where id = p_org;
    return false;
  end if;
  update public.organizations
     set plan = 'free',
         beta_plan_until = null,
         plan_period_start = now(),
         plan_period_end = now() + interval '1 month',
         credits_granted_for = null,
         plan_upgrade_granted_for = null
   where id = p_org;
  perform private.apply_period_grant(p_org, p_free_allowance);
  return true;
end;
$$;

revoke execute on function public.grant_beta_plan(uuid, public.plan_id, integer, timestamptz) from public, anon, authenticated;
revoke execute on function public.end_beta_plan(uuid, integer) from public, anon, authenticated;
grant execute on function public.grant_beta_plan(uuid, public.plan_id, integer, timestamptz) to service_role;
grant execute on function public.end_beta_plan(uuid, integer) to service_role;
