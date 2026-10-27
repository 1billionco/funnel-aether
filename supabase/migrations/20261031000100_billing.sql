-- M7 Billing (spec §5, §12): subscriptions, checkouts, webhook idempotency,
-- NG credit packs. Plans switch only on a signature-verified payment event,
-- through the service-role functions below. We store provider IDs only:
-- never card or bank details.

create type public.billing_provider as enum ('stripe', 'paystack', 'mock');
create type public.subscription_status as enum ('active', 'past_due', 'non_renewing', 'cancelled', 'incomplete');
create type public.checkout_kind as enum ('subscription', 'credit_pack');
create type public.checkout_status as enum ('pending', 'paid', 'failed', 'expired');

-- ---------------------------------------------------------------- tables
create table public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  provider public.billing_provider not null,
  provider_customer_id text check (char_length(provider_customer_id) <= 120),
  provider_sub_id text check (char_length(provider_sub_id) <= 120),
  plan public.plan_id not null check (plan <> 'free'),
  status public.subscription_status not null default 'active',
  current_period_end timestamptz,
  cancel_at timestamptz,
  -- Country the payment came from (ISO 3166-1 alpha-2), for the market geo-fence check.
  payment_country text check (payment_country ~ '^[A-Z]{2}$'),
  last_payment_failed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (provider, provider_sub_id)
);
create index subscriptions_org_idx on public.subscriptions (org_id, created_at desc);
create index subscriptions_customer_idx on public.subscriptions (provider, provider_customer_id);
create trigger subscriptions_touch before update on public.subscriptions
  for each row execute function private.touch_updated_at();

-- One row per checkout we start. Its id is the reference we hand the provider
-- (Stripe client_reference_id / metadata, Paystack reference), so a webhook
-- can only ever complete a checkout we created, for the amount we expected.
create table public.billing_checkouts (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  provider public.billing_provider not null,
  kind public.checkout_kind not null,
  plan public.plan_id check (plan is null or plan <> 'free'),
  pack_id text check (char_length(pack_id) <= 40),
  credits integer check (credits is null or credits > 0),
  amount_minor bigint not null check (amount_minor >= 0),
  currency public.currency not null,
  customer_email text check (char_length(customer_email) <= 320),
  status public.checkout_status not null default 'pending',
  provider_ref text check (char_length(provider_ref) <= 200),
  error text check (char_length(error) <= 300),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  paid_at timestamptz,
  check ((kind = 'subscription' and plan is not null) or (kind = 'credit_pack' and pack_id is not null and credits is not null))
);
-- One subscription row per checkout: racing deliveries (Paystack sends charge.success and
-- subscription.create together) upsert the same row instead of creating a ghost.
alter table public.subscriptions
  add column checkout_id uuid unique references public.billing_checkouts (id) on delete set null;

create index billing_checkouts_org_idx on public.billing_checkouts (org_id, created_at desc);
create index billing_checkouts_email_idx on public.billing_checkouts (provider, lower(customer_email), created_at desc);

-- Every webhook event once: providers retry, so the event id decides.
create table public.billing_events (
  id bigint generated always as identity primary key,
  provider public.billing_provider not null,
  event_id text not null check (char_length(event_id) <= 200),
  type text not null check (char_length(type) <= 80),
  org_id uuid references public.organizations (id) on delete set null,
  received_at timestamptz not null default now(),
  -- Set while one delivery is being handled, so a concurrent retry waits its turn.
  claimed_at timestamptz,
  processed_at timestamptz,
  error text check (char_length(error) <= 500),
  unique (provider, event_id)
);
create index billing_events_unprocessed_idx on public.billing_events (received_at) where processed_at is null;

-- Payment country didn't match the declared market (flag for review, never block; spec §5).
alter table public.organizations add column billing_flag text check (char_length(billing_flag) <= 200);
-- Paid credit-pack credits still unspent, so the monthly top-up never absorbs them (D-061).
alter table public.organizations
  add column pack_balance_milli integer not null default 0 check (pack_balance_milli >= 0),
  -- Period in which an upgrade's extra allowance was granted (at most once per period).
  add column plan_upgrade_granted_for timestamptz;

-- NG credit pack prices in naira, set by the founder in /admin. Missing = not on sale.
alter table public.app_settings
  add column credit_pack_prices_ngn jsonb not null default '{}'::jsonb
    check (jsonb_typeof(credit_pack_prices_ngn) = 'object');

-- ---------------------------------------------------------------- RLS
alter table public.subscriptions enable row level security;
alter table public.billing_checkouts enable row level security;
alter table public.billing_events enable row level security;

create policy subscriptions_select on public.subscriptions for select to authenticated
  using (private.is_org_member(org_id));
create policy billing_checkouts_select on public.billing_checkouts for select to authenticated
  using (private.is_org_member(org_id));
-- Writes only from the server after verification (service role).
revoke insert, update, delete on public.subscriptions, public.billing_checkouts from authenticated, anon;
revoke all on public.billing_events from authenticated, anon;

-- ---------------------------------------------------------------- functions (service role only)

-- Monthly allowance, now aware of paid pack credits (replaces the M3 version).
-- The balance is the monthly part plus pack credits; the monthly part is spent
-- first. A new period tops up only the monthly part, so paid pack credits are
-- never absorbed by the allowance (D-061). Caller must hold the org row lock.
create or replace function private.apply_period_grant(p_org uuid, p_allowance integer)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_org public.organizations;
  v_pack integer;
  v_delta integer;
begin
  select * into v_org from public.organizations where id = p_org;
  while v_org.plan_period_end <= now() loop
    update public.organizations
       set plan_period_start = plan_period_end,
           plan_period_end = plan_period_end + interval '1 month'
     where id = p_org
    returning * into v_org;
  end loop;
  if v_org.credits_granted_for is not null and v_org.credits_granted_for >= v_org.plan_period_start then
    return v_org.credit_balance_milli;
  end if;
  -- Spending takes the monthly part first, so whatever is left of the balance below the
  -- pack figure is what remains of the packs.
  v_pack := least(v_org.pack_balance_milli, greatest(v_org.credit_balance_milli, 0));
  v_delta := greatest(0, p_allowance - (v_org.credit_balance_milli - v_pack));
  update public.organizations
     set credit_balance_milli = credit_balance_milli + v_delta,
         pack_balance_milli = v_pack,
         credits_granted_for = plan_period_start
   where id = p_org
  returning * into v_org;
  insert into public.credit_ledger (org_id, delta, reason, balance_after, note)
  values (p_org, v_delta, 'monthly_grant', v_org.credit_balance_milli, 'Monthly allowance');
  return v_org.credit_balance_milli;
end;
$$;

-- Switches an org's plan after a verified payment event. Credits follow the
-- change, never a calendar trick (D-067):
--  * free -> paid (or back to free): a new period starts now and the monthly
--    part is topped up to the new allowance;
--  * paid -> paid upgrade: the allowance difference is added once per period,
--    so switching back and forth can't refill credits;
--  * paid -> paid downgrade, or the same plan (renewals): no credit change; the
--    lazy monthly grant handles each new period.
-- The first paid plan locks the market (spec §5).
create or replace function public.apply_plan_change(
  p_org uuid,
  p_plan public.plan_id,
  p_allowance integer,
  p_period_end timestamptz,
  p_old_allowance integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org public.organizations;
  v_balance integer;
  v_delta integer := 0;
begin
  if p_allowance < 0 or p_old_allowance < 0 then raise exception 'bad_allowance' using errcode = '22023'; end if;
  select * into v_org from public.organizations where id = p_org for update;
  if not found then raise exception 'org_not_found' using errcode = 'P0002'; end if;

  if v_org.plan = p_plan then
    return jsonb_build_object('from', v_org.plan, 'to', p_plan, 'balance', v_org.credit_balance_milli, 'changed', false);
  end if;

  if v_org.plan = 'free' or p_plan = 'free' then
    update public.organizations
       set plan = p_plan,
           plan_period_start = now(),
           plan_period_end = greatest(coalesce(p_period_end, now() + interval '1 month'), now() + interval '1 day'),
           market_locked = market_locked or p_plan <> 'free',
           credits_granted_for = null,
           plan_upgrade_granted_for = null
     where id = p_org;
    v_balance := private.apply_period_grant(p_org, p_allowance);
  else
    update public.organizations set plan = p_plan, market_locked = true where id = p_org;
    if p_allowance > p_old_allowance
       and (v_org.plan_upgrade_granted_for is null or v_org.plan_upgrade_granted_for < v_org.plan_period_start) then
      v_delta := p_allowance - p_old_allowance;
      update public.organizations
         set credit_balance_milli = credit_balance_milli + v_delta,
             plan_upgrade_granted_for = plan_period_start
       where id = p_org;
    end if;
    select credit_balance_milli into v_balance from public.organizations where id = p_org;
    if v_delta > 0 then
      insert into public.credit_ledger (org_id, delta, reason, balance_after, note)
      values (p_org, v_delta, 'monthly_grant', v_balance, 'Plan upgrade');
    end if;
  end if;
  return jsonb_build_object('from', v_org.plan, 'to', p_plan, 'balance', v_balance, 'changed', true);
end;
$$;

-- Completes a credit-pack checkout exactly once, and only for the provider,
-- amount and currency we asked for. Returns ok, or a reason it didn't credit anything.
create or replace function public.complete_pack_purchase(
  p_checkout uuid,
  p_provider public.billing_provider,
  p_provider_ref text,
  p_amount_minor bigint,
  p_currency text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_c public.billing_checkouts;
  v_balance integer;
begin
  select * into v_c from public.billing_checkouts where id = p_checkout for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'unknown_checkout'); end if;
  if v_c.kind <> 'credit_pack' or v_c.provider <> p_provider then
    return jsonb_build_object('ok', false, 'reason', 'wrong_checkout');
  end if;
  if v_c.status = 'paid' then return jsonb_build_object('ok', false, 'reason', 'duplicate', 'org_id', v_c.org_id); end if;
  -- "is distinct from" so a missing amount can never pass the check.
  if p_amount_minor is distinct from v_c.amount_minor or p_currency is distinct from v_c.currency::text then
    update public.billing_checkouts
       set status = 'failed', error = format('Paid %s %s, expected %s %s', p_amount_minor, p_currency, v_c.amount_minor, v_c.currency)
     where id = p_checkout;
    return jsonb_build_object('ok', false, 'reason', 'amount_mismatch', 'org_id', v_c.org_id);
  end if;

  perform 1 from public.organizations where id = v_c.org_id for update;
  update public.billing_checkouts
     set status = 'paid', paid_at = now(), provider_ref = left(p_provider_ref, 200)
   where id = p_checkout;
  update public.organizations
     set pack_balance_milli = least(pack_balance_milli, greatest(credit_balance_milli, 0)) + v_c.credits * 1000,
         credit_balance_milli = credit_balance_milli + v_c.credits * 1000,
         market_locked = true
   where id = v_c.org_id
  returning credit_balance_milli into v_balance;
  insert into public.credit_ledger (org_id, delta, reason, ref_id, balance_after, note)
  values (v_c.org_id, v_c.credits * 1000, 'pack_purchase', v_c.id, v_balance,
          format('%s credit pack', v_c.credits));
  return jsonb_build_object('ok', true, 'org_id', v_c.org_id, 'credits', v_c.credits, 'balance', v_balance);
end;
$$;

revoke execute on function public.apply_plan_change(uuid, public.plan_id, integer, timestamptz, integer) from public, anon, authenticated;
revoke execute on function public.complete_pack_purchase(uuid, public.billing_provider, text, bigint, text) from public, anon, authenticated;
grant execute on function public.apply_plan_change(uuid, public.plan_id, integer, timestamptz, integer) to service_role;
grant execute on function public.complete_pack_purchase(uuid, public.billing_provider, text, bigint, text) to service_role;
