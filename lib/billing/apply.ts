import { track } from "../analytics/events";
import { limit, type PlanId } from "../credits/plans";
import type { ServiceSupabase } from "../db/service";
import { parseEnv, type Env } from "../env";

import { sendBillingEmail } from "./emails";
import type { BillingEvent, PaidPlan, ProviderName, SubStatus, VerifiedEvent } from "./types";

/** A problem retrying won't fix (unknown checkout, wrong amount): record it, answer 200. */
export class BillingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BillingError";
  }
}

export type ProcessResult = { status: "processed" | "duplicate" | "busy"; note?: string };

/**
 * Handles one verified provider event exactly once. Providers retry, so the
 * event id is recorded first; a concurrent delivery of the same event sees it
 * claimed and backs off. Permanent problems are recorded on the event for the
 * founder admin; anything else is rethrown so the provider retries.
 */
export async function processBillingEvent(
  db: ServiceSupabase,
  v: VerifiedEvent,
  /** Netlify functions pass their own env (Netlify.env), route handlers use process.env. */
  env: Env = parseEnv(),
): Promise<ProcessResult> {
  const recorded = await db
    .from("billing_events")
    .upsert(
      { provider: v.provider, event_id: v.eventId, type: v.type },
      { onConflict: "provider,event_id", ignoreDuplicates: true },
    );
  if (recorded.error) throw new Error(`record event: ${recorded.error.message}`);
  const staleClaim = new Date(Date.now() - 2 * 60_000).toISOString();
  const { data: claimed } = await db
    .from("billing_events")
    .update({ claimed_at: new Date().toISOString() })
    .eq("provider", v.provider)
    .eq("event_id", v.eventId)
    .is("processed_at", null)
    .or(`claimed_at.is.null,claimed_at.lt.${staleClaim}`)
    .select("id")
    .maybeSingle();
  if (!claimed) {
    const { data: row } = await db
      .from("billing_events")
      .select("processed_at")
      .eq("provider", v.provider)
      .eq("event_id", v.eventId)
      .single();
    return { status: row?.processed_at ? "duplicate" : "busy" };
  }

  try {
    const { orgId, note } = await applyBillingEvent(
      { db, env, provider: v.provider, eventId: v.eventId },
      v.event,
    );
    // If this write fails the event is retried; every effect above is safe to repeat.
    must(
      await db
        .from("billing_events")
        .update({
          processed_at: new Date().toISOString(),
          org_id: orgId,
          error: note ? note.slice(0, 500) : null,
        })
        .eq("id", claimed.id),
      "mark processed",
    );
    return { status: "processed", note };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    if (e instanceof BillingError) {
      await db
        .from("billing_events")
        .update({ processed_at: new Date().toISOString(), error: message.slice(0, 500) })
        .eq("id", claimed.id);
      return { status: "processed", note: message };
    }
    await db
      .from("billing_events")
      .update({ claimed_at: null, error: message.slice(0, 500) })
      .eq("id", claimed.id);
    throw e;
  }
}

type SubRow = {
  id: string;
  org_id: string;
  plan: PaidPlan;
  status: SubStatus;
  provider_sub_id: string | null;
  provider_customer_id: string | null;
  last_payment_failed_at: string | null;
};
type OrgRow = {
  id: string;
  name: string;
  plan: PlanId;
  market: "UK" | "NG";
  beta_plan_until: string | null;
};
type Ctx = { db: ServiceSupabase; env: Env; provider: ProviderName; eventId: string };

const SUB_COLUMNS =
  "id, org_id, plan, status, provider_sub_id, provider_customer_id, last_payment_failed_at, current_period_end";
const LIVE: SubStatus[] = ["active", "past_due", "non_renewing"];
const isLive = (s: string) => (LIVE as string[]).includes(s);
const MONTH_MS = 30 * 86_400_000;

/** Throws (so the provider retries) when a write we depend on fails. */
function must(res: { error: { message: string } | null }, what: string) {
  if (res.error) throw new Error(`${what}: ${res.error.message}`);
}

async function getOrg(db: ServiceSupabase, orgId: string): Promise<OrgRow> {
  const { data } = await db
    .from("organizations")
    .select("id, name, plan, market, beta_plan_until")
    .eq("id", orgId)
    .single();
  if (!data) throw new BillingError(`Organisation ${orgId} not found`);
  return data as OrgRow;
}

/**
 * Finds our subscription row. An exact provider subscription id wins. Otherwise
 * we fall back to the customer, which needs care: Paystack keeps one customer
 * code per email, so one owner's businesses can share it. The fallback can be
 * narrowed to an org and a plan, prefers live rows, then rows still waiting
 * for their subscription code, then the one due soonest.
 */
async function findSub(
  db: ServiceSupabase,
  provider: ProviderName,
  subscriptionId: string | null,
  customerId: string | null,
  opts: { orgId?: string; plan?: PaidPlan | null; rowId?: string } = {},
): Promise<SubRow | null> {
  if (opts.rowId) {
    const { data } = await db
      .from("subscriptions")
      .select(SUB_COLUMNS)
      .eq("id", opts.rowId)
      .maybeSingle();
    return (data as SubRow | null) ?? null;
  }
  if (subscriptionId) {
    const { data } = await db
      .from("subscriptions")
      .select(SUB_COLUMNS)
      .eq("provider", provider)
      .eq("provider_sub_id", subscriptionId)
      .maybeSingle();
    if (data) return data as SubRow;
  }
  if (!customerId) return null;
  let q = db
    .from("subscriptions")
    .select(SUB_COLUMNS)
    .eq("provider", provider)
    .eq("provider_customer_id", customerId);
  if (opts.orgId) q = q.eq("org_id", opts.orgId);
  if (opts.plan) q = q.eq("plan", opts.plan);
  // A specific subscription id that didn't match must not land on another live subscription.
  if (subscriptionId) q = q.is("provider_sub_id", null);
  const { data } = await q.order("created_at", { ascending: false }).limit(10);
  const rows = (data ?? []) as (SubRow & { current_period_end: string | null })[];
  if (!rows.length) return null;
  const rank = (r: (typeof rows)[number]) =>
    (isLive(r.status) ? 0 : 2) + (r.provider_sub_id ? 1 : 0);
  rows.sort(
    (a, b) =>
      rank(a) - rank(b) || (a.current_period_end ?? "").localeCompare(b.current_period_end ?? ""),
  );
  return rows[0]!;
}

async function changePlan(db: ServiceSupabase, org: OrgRow, plan: PlanId, periodEnd: Date | null) {
  const { error } = await db.rpc("apply_plan_change", {
    p_org: org.id,
    p_plan: plan,
    p_allowance: limit({ plan, market: org.market }, "monthly_credits_milli"),
    p_period_end: periodEnd?.toISOString() ?? (null as unknown as string),
    // Lets the database grant only an upgrade's difference, once per period (D-067).
    p_old_allowance: limit({ plan: org.plan, market: org.market }, "monthly_credits_milli"),
  });
  if (error) throw new Error(`apply_plan_change: ${error.message}`);
}

/** Paying from a country that doesn't match the declared market is flagged, never blocked (spec §5). */
async function checkCountry(db: ServiceSupabase, org: OrgRow, country: string | null) {
  if (!country) return;
  const expected = org.market === "UK" ? "GB" : "NG";
  if (country.toUpperCase() === expected) return;
  must(
    await db
      .from("organizations")
      .update({ billing_flag: `Paid from ${country.toUpperCase()}; registered as ${org.market}` })
      .eq("id", org.id),
    "billing flag",
  );
}

async function applyBillingEvent(
  ctx: Ctx,
  ev: BillingEvent,
): Promise<{ orgId: string | null; note?: string }> {
  const { db, provider } = ctx;
  switch (ev.kind) {
    case "ignored":
      return { orgId: null, note: `Ignored: ${ev.reason}` };

    case "subscription_active":
      return activate(ctx, ev);

    case "subscription_updated": {
      let sub = await findSub(db, provider, ev.subscriptionId || null, ev.customerId, {
        plan: ev.plan,
      });
      if (!sub && provider === "paystack" && ev.customerEmail && ev.plan) {
        // Paystack can send subscription.create before charge.success: match our checkout by email.
        const checkout = await recentCheckoutByEmail(db, provider, ev.customerEmail, ev.plan);
        if (checkout)
          return activate(ctx, {
            kind: "subscription_active",
            checkoutId: checkout,
            orgId: null,
            customerId: ev.customerId,
            subscriptionId: ev.subscriptionId || null,
            plan: ev.plan,
            periodEnd: ev.periodEnd,
            country: null,
            customerEmail: ev.customerEmail,
          });
      }
      if (!sub) return { orgId: null, note: "No matching subscription yet" };
      // Ended here (e.g. after the grace period): only a successful payment brings it back.
      if (sub.status === "cancelled")
        return { orgId: sub.org_id, note: "Update for a subscription we've already ended" };
      if (ev.status === "cancelled") return end(ctx, sub);
      // Providers don't guarantee order: an old "incomplete" must not undo a live subscription.
      const status = ev.status === "incomplete" && isLive(sub.status) ? sub.status : ev.status;
      must(
        await db
          .from("subscriptions")
          .update({
            provider_sub_id: sub.provider_sub_id ?? (ev.subscriptionId || null),
            status,
            ...(ev.periodEnd ? { current_period_end: ev.periodEnd.toISOString() } : {}),
            cancel_at: ev.cancelAt?.toISOString() ?? null,
            ...(ev.plan ? { plan: ev.plan } : {}),
          })
          .eq("id", sub.id),
        "subscription update",
      );
      sub = { ...sub, status };
      const org = await getOrg(db, sub.org_id);
      // A plan switch (e.g. Growth → Advanced in the Stripe portal) changes entitlements now.
      if (ev.plan && ev.plan !== org.plan && isLive(status))
        await changePlan(db, org, ev.plan, ev.periodEnd);
      return { orgId: org.id };
    }

    case "subscription_renewed": {
      if (!ev.subscriptionId && ev.customerId) {
        // Paystack renewals name only the customer, which one owner's businesses can share.
        let q = db
          .from("subscriptions")
          .select("id", { count: "exact", head: true })
          .eq("provider", provider)
          .eq("provider_customer_id", ev.customerId)
          .in("status", LIVE);
        if (ev.plan) q = q.eq("plan", ev.plan);
        const { count } = await q;
        if ((count ?? 0) > 1)
          throw new BillingError(
            "Renewal matches more than one business for this customer: check manually",
          );
      }
      const sub = await findSub(db, provider, ev.subscriptionId, ev.customerId, { plan: ev.plan });
      if (!sub) return { orgId: null, note: "Renewal for an unknown subscription" };
      const org = await getOrg(db, sub.org_id);
      // Paystack renewals don't say when the next one is due: a month from now.
      const periodEnd = ev.periodEnd ?? new Date(Date.now() + MONTH_MS);
      must(
        await db
          .from("subscriptions")
          .update({
            status: "active",
            last_payment_failed_at: null,
            cancel_at: null,
            current_period_end: periodEnd.toISOString(),
          })
          .eq("id", sub.id),
        "subscription renewal",
      );
      // Same plan: nothing to grant here; the monthly allowance arrives with the new period
      // (granting here too would double it). Only a plan we'd ended comes back.
      if (org.plan !== sub.plan) await changePlan(db, org, sub.plan, periodEnd);
      return {
        orgId: org.id,
        note:
          sub.status === "cancelled"
            ? "Payment received after we'd ended the plan: restored"
            : undefined,
      };
    }

    case "subscription_ended": {
      const sub = await findSub(db, provider, ev.subscriptionId, ev.customerId, {
        rowId: ev.rowId,
      });
      if (!sub) return { orgId: null, note: "Cancellation for an unknown subscription" };
      if (sub.status === "cancelled") return { orgId: sub.org_id, note: "Already ended" };
      return end(ctx, sub);
    }

    case "payment_failed": {
      const sub = await findSub(db, provider, ev.subscriptionId, ev.customerId);
      if (!sub) return { orgId: null, note: "Failed payment for an unknown subscription" };
      if (sub.status === "cancelled")
        return { orgId: sub.org_id, note: "Failed payment for a plan we've already ended" };
      must(
        await db
          .from("subscriptions")
          .update({
            status: "past_due",
            // The grace period counts from the first failure, not the latest retry (D-064).
            last_payment_failed_at: sub.last_payment_failed_at ?? new Date().toISOString(),
          })
          .eq("id", sub.id),
        "subscription past due",
      );
      const org = await getOrg(db, sub.org_id);
      // Paid features stay on while the provider retries; the plan only ends on cancellation.
      await sendBillingEmail(
        db,
        org,
        "payment_failed",
        `dunning-${ctx.eventId}`,
        {
          invoiceUrl: ev.invoiceUrl,
          nextAttempt: ev.nextAttempt,
        },
        ctx.env,
      );
      return { orgId: org.id };
    }

    case "pack_paid": {
      const { data, error } = await db.rpc("complete_pack_purchase", {
        p_checkout: ev.checkoutId,
        p_provider: provider,
        p_provider_ref: ev.providerRef,
        p_amount_minor: ev.amountMinor,
        p_currency: ev.currency,
      });
      if (error) {
        if (/invalid input syntax for type uuid/.test(error.message))
          throw new BillingError("Credit pack payment for an unknown checkout");
        throw new Error(`complete_pack_purchase: ${error.message}`);
      }
      const r = data as { ok: boolean; reason?: string; org_id?: string; credits?: number };
      if (!r.ok && r.reason !== "duplicate")
        throw new BillingError(`Credit pack not credited: ${r.reason ?? "unknown"}`);
      if (r.ok && r.org_id) {
        const org = await getOrg(db, r.org_id);
        await checkCountry(db, org, ev.country);
        await track(
          {
            name: "credit_pack_purchased",
            orgId: org.id,
            props: { provider, credits: r.credits ?? 0 },
          },
          db,
        );
      }
      return { orgId: r.org_id ?? null, note: r.ok ? undefined : "Already credited" };
    }
  }
}

/** ilike treats % and _ as wildcards; an email must match exactly (case-insensitively). */
const likeLiteral = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

async function recentCheckoutByEmail(
  db: ServiceSupabase,
  provider: ProviderName,
  email: string,
  plan: PaidPlan,
) {
  const { data } = await db
    .from("billing_checkouts")
    .select("id")
    .eq("provider", provider)
    .eq("kind", "subscription")
    .eq("plan", plan)
    .eq("status", "pending")
    .ilike("customer_email", likeLiteral(email))
    .gte("created_at", new Date(Date.now() - 2 * 86_400_000).toISOString())
    .order("created_at", { ascending: false })
    .limit(2);
  // Two pending checkouts for the same email and plan (e.g. two businesses): don't guess.
  return data?.length === 1 ? data[0]!.id : null;
}

async function activate(
  ctx: Ctx,
  ev: Extract<BillingEvent, { kind: "subscription_active" }>,
): Promise<{ orgId: string; note?: string }> {
  const { db, provider } = ctx;
  if (!ev.checkoutId) throw new BillingError("Subscription payment without our checkout reference");
  const { data: checkout } = await db
    .from("billing_checkouts")
    .select("id, org_id, provider, kind, plan, status")
    .eq("id", ev.checkoutId)
    .maybeSingle();
  if (!checkout || checkout.provider !== provider || checkout.kind !== "subscription")
    throw new BillingError("Subscription payment for an unknown checkout");
  if (ev.orgId && ev.orgId !== checkout.org_id)
    throw new BillingError("Checkout belongs to a different organisation");
  // The plan is what the customer actually paid for (provider price/plan code), else what we sold.
  const plan = (ev.plan ?? checkout.plan) as PaidPlan;
  const org = await getOrg(db, checkout.org_id);
  const note =
    ev.plan && ev.plan !== checkout.plan
      ? `Paid for ${ev.plan}, checkout was for ${checkout.plan}`
      : undefined;

  if (ev.subscriptionId) {
    const exact = await findSub(db, provider, ev.subscriptionId, null);
    if (exact && exact.org_id !== org.id)
      throw new BillingError("That subscription is already linked to another organisation");
  }
  // The row for this checkout, if a concurrent delivery already made it; else this org's
  // live row or exact subscription. A re-subscribe gets a new row.
  const { data: forCheckout } = await db
    .from("subscriptions")
    .select(SUB_COLUMNS)
    .eq("checkout_id", checkout.id)
    .maybeSingle();
  const candidate =
    (forCheckout as SubRow | null) ??
    (await findSub(db, provider, ev.subscriptionId, ev.customerId, { orgId: org.id }));
  const existing =
    candidate &&
    (candidate === forCheckout ||
      candidate.provider_sub_id === ev.subscriptionId ||
      isLive(candidate.status))
      ? candidate
      : null;
  const row = {
    org_id: org.id,
    provider,
    provider_customer_id: ev.customerId,
    plan,
    status: "active" as const,
    last_payment_failed_at: null,
    ...(ev.subscriptionId ? { provider_sub_id: ev.subscriptionId } : {}),
    ...(ev.periodEnd ? { current_period_end: ev.periodEnd.toISOString() } : {}),
    ...(ev.country ? { payment_country: ev.country.toUpperCase().slice(0, 2) } : {}),
  };
  if (existing)
    must(await db.from("subscriptions").update(row).eq("id", existing.id), "subscription update");
  else
    // Keyed on the checkout: two racing deliveries for one payment end up in one row.
    must(
      await db
        .from("subscriptions")
        .upsert({ ...row, checkout_id: checkout.id }, { onConflict: "checkout_id" }),
      "subscription insert",
    );
  must(
    await db
      .from("billing_checkouts")
      .update({
        status: "paid",
        paid_at: new Date().toISOString(),
        provider_ref: ev.subscriptionId ?? ev.customerId,
      })
      .eq("id", checkout.id)
      .neq("status", "paid"),
    "checkout paid",
  );

  await checkCountry(db, org, ev.country);
  // Two checkouts paid (e.g. two tabs): keep both, but tell the founder so one can be refunded.
  const { count: live } = await db
    .from("subscriptions")
    .select("id", { count: "exact", head: true })
    .eq("org_id", org.id)
    .in("status", LIVE);
  const double =
    (live ?? 0) > 1
      ? "Second active subscription for this business: check for a double payment"
      : undefined;
  // A free beta plan counts as not paying yet: this is their first paid plan.
  const wasFree = org.plan === "free" || !!org.beta_plan_until;
  // A real payment locks the market (spec §5) and replaces any free beta plan, even when
  // the plan itself doesn't change (beta Growth → paid Growth).
  must(
    await db
      .from("organizations")
      .update({ beta_plan_until: null, market_locked: true })
      .eq("id", org.id),
    "record first payment",
  );
  if (org.plan !== plan || checkout.status !== "paid")
    await changePlan(db, org, plan, ev.periodEnd);
  if (wasFree)
    await track({ name: "subscription_started", orgId: org.id, props: { provider, plan } }, db);
  return { orgId: org.id, note: double ?? note };
}

async function end(ctx: Ctx, sub: SubRow): Promise<{ orgId: string }> {
  const { db } = ctx;
  must(
    await db
      .from("subscriptions")
      .update({ status: "cancelled", cancel_at: new Date().toISOString() })
      .eq("id", sub.id),
    "subscription cancel",
  );
  const org = await getOrg(db, sub.org_id);
  const { count } = await db
    .from("subscriptions")
    .select("id", { count: "exact", head: true })
    .eq("org_id", org.id)
    .in("status", LIVE);
  if (!count && org.plan !== "free") {
    await changePlan(db, org, "free", null);
    await track({ name: "subscription_cancelled", orgId: org.id, props: { plan: sub.plan } }, db);
    await sendBillingEmail(db, org, "plan_ended", `ended-${sub.id}`, {}, ctx.env);
  }
  return { orgId: org.id };
}
