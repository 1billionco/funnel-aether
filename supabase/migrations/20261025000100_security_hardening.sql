-- Security hardening after the M0–M3 audit (DECISIONS D-034).
--
-- 1. Invite codes are human-chosen (e.g. LTU-BETA), so they must not be
--    guessable by calling the Data API directly with the public anon key.
--    check_invite_code and create_organization become service-role only; the
--    server calls them after its per-IP and per-user rate limits.
-- 2. AI calls outside the credit flow (brand summary) respect the kill switch
--    and global daily budget, and their cost counts towards it.

-- ---------------------------------------------------------------- invites
revoke execute on function public.check_invite_code(text) from public, anon, authenticated;
grant execute on function public.check_invite_code(text) to service_role;

drop function public.create_organization(text, public.market, text, text);

-- Same rules as before; the caller (service role) passes the verified user id.
create function public.create_organization(
  p_user uuid,
  p_name text,
  p_market public.market,
  p_timezone text default null,
  p_invite_code text default null
)
returns public.organizations
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := p_user;
  v_settings public.app_settings;
  v_is_founder boolean;
  v_code text := nullif(upper(btrim(coalesce(p_invite_code, ''))), '');
  v_invite public.beta_invites;
  v_base text;
  v_slug text;
  v_org public.organizations;
  v_attempt integer := 0;
begin
  if v_user is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if p_name is null or char_length(btrim(p_name)) = 0 then
    raise exception 'invalid_name' using errcode = '22023';
  end if;

  select * into v_settings from public.app_settings where id for update;
  select coalesce(is_founder_admin, false) into v_is_founder
    from public.profiles where user_id = v_user;
  v_is_founder := coalesce(v_is_founder, false);

  if not v_is_founder then
    if v_settings.signup_mode = 'closed' then
      raise exception 'signups_closed' using errcode = 'P0001';
    end if;

    if exists (select 1 from public.memberships where user_id = v_user and role = 'owner') then
      raise exception 'already_owns_org' using errcode = 'P0001';
    end if;

    if (select count(*) from public.organizations where deleted_at is null) >= v_settings.max_orgs then
      raise exception 'beta_full' using errcode = 'P0001';
    end if;

    if v_settings.signup_mode = 'invite' then
      if v_code is null then
        raise exception 'invite_required' using errcode = 'P0001';
      end if;
      select * into v_invite from public.beta_invites where code = v_code for update;
      if not found
         or v_invite.used_count >= v_invite.max_uses
         or (v_invite.expires_at is not null and v_invite.expires_at <= now()) then
        raise exception 'invite_invalid' using errcode = 'P0001';
      end if;
      if v_invite.market is not null and v_invite.market <> p_market then
        raise exception 'invite_wrong_market' using errcode = 'P0001';
      end if;
    end if;
  end if;

  v_base := private.slugify(p_name);
  if char_length(v_base) < 3 or private.is_reserved_slug(v_base) then
    v_base := 'org-' || v_base;
  end if;
  v_base := trim(both '-' from left(v_base, 40));
  v_slug := v_base;
  while exists (select 1 from public.organizations where slug = v_slug) loop
    v_attempt := v_attempt + 1;
    v_slug := v_base || '-' || substr(md5(random()::text), 1, 4);
    if v_attempt > 20 then
      raise exception 'slug_unavailable';
    end if;
  end loop;

  insert into public.organizations (name, slug, market, currency, timezone, lite_mode_default, created_by)
  values (
    btrim(p_name),
    v_slug,
    p_market,
    case p_market when 'UK' then 'GBP'::public.currency else 'NGN'::public.currency end,
    coalesce(nullif(p_timezone, ''), case p_market when 'UK' then 'Europe/London' else 'Africa/Lagos' end),
    p_market = 'NG',
    v_user
  )
  returning * into v_org;

  insert into public.memberships (org_id, user_id, role) values (v_org.id, v_user, 'owner');

  if v_invite.code is not null then
    update public.beta_invites set used_count = used_count + 1 where code = v_invite.code;
    insert into public.invite_redemptions (code, org_id, user_id) values (v_invite.code, v_org.id, v_user);
  end if;

  insert into public.events (org_id, user_id, name, props)
  values (v_org.id, v_user, 'onboarding_started',
          jsonb_build_object('market', p_market, 'invite', v_invite.code is not null));

  return v_org;
end;
$$;
revoke execute on function public.create_organization(uuid, text, public.market, text, text)
  from public, anon, authenticated;
grant execute on function public.create_organization(uuid, text, public.market, text, text)
  to service_role;

-- ---------------------------------------------------------------- AI spend gate
-- For AI calls that are not charged as credits. Returns null when the call may
-- go ahead, otherwise 'ai_paused' or 'budget_exceeded'.
create or replace function public.ai_spend_gate(p_est_cost_usd numeric)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_settings public.app_settings;
  v_spend public.ai_daily_spend;
begin
  select * into v_settings from public.app_settings where id;
  if v_settings.ai_kill_switch then
    return 'ai_paused';
  end if;
  select * into v_spend from public.ai_daily_spend
   where day = (now() at time zone 'utc')::date;
  if coalesce(v_spend.reserved_usd, 0) + coalesce(v_spend.actual_usd, 0) + p_est_cost_usd
     > v_settings.ai_daily_budget_usd then
    return 'budget_exceeded';
  end if;
  return null;
end;
$$;

create or replace function public.record_ai_spend(p_cost_usd numeric)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.ai_daily_spend (day, actual_usd)
  values ((now() at time zone 'utc')::date, greatest(0, p_cost_usd))
  on conflict (day) do update
    set actual_usd = public.ai_daily_spend.actual_usd + greatest(0, excluded.actual_usd);
$$;

revoke execute on function public.ai_spend_gate(numeric) from public, anon, authenticated;
revoke execute on function public.record_ai_spend(numeric) from public, anon, authenticated;
grant execute on function public.ai_spend_gate(numeric) to service_role;
grant execute on function public.record_ai_spend(numeric) to service_role;

-- ---------------------------------------------------------------- defence in depth
-- These run as the caller (RLS applies), but signed-out visitors never need them.
revoke execute on function public.match_brand_chunks(uuid, extensions.vector, text, integer)
  from public, anon;
revoke execute on function public.brand_centroid(uuid, text) from public, anon;
revoke execute on function public.brand_document_stats(uuid) from public, anon;
