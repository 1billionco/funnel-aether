import "server-only";

import { track } from "@/lib/analytics/events";
import { CREDIT_PACKS, PLANS, canBuyPacks } from "@/lib/credits/plans";
import type { ServiceSupabase } from "@/lib/db/service";
import { parseEnv, type Env } from "@/lib/env";

import { billingMode, canStartCheckout, packMode, providerFor } from "./mode";
import { initializePaystack, paystackPlanFor } from "./paystack";
import { createStripeCheckout } from "./stripe";
import type { PaidPlan } from "./types";

type Org = { id: string; slug: string; market: "UK" | "NG"; currency: "GBP" | "NGN" };
type Result = { ok: true; url: string } | { ok: false; message: string };

// Shown after the click is recorded as interest (upgrade_clicked, D-075).
const OFF =
  "Thanks, we've noted your interest. Payments aren't open yet; we'll let you know when they are.";
const TESTING = OFF;

/** Statuses that mean the org already pays (change or cancel it in Manage billing instead). */
export const LIVE_SUB_STATUSES = ["active", "past_due", "non_renewing"] as const;

/** NG pack prices set in /admin (whole naira). Unpriced packs aren't on sale. */
export async function packPrices(db: ServiceSupabase): Promise<Record<string, number>> {
  const { data } = await db
    .from("app_settings")
    .select("credit_pack_prices_ngn")
    .eq("id", true)
    .single();
  const raw = (data?.credit_pack_prices_ngn ?? {}) as Record<string, unknown>;
  const out: Record<string, number> = {};
  for (const p of CREDIT_PACKS) {
    const v = Number(raw[p.id]);
    if (Number.isInteger(v) && v > 0) out[p.id] = v;
  }
  return out;
}

/**
 * Starts a subscription checkout with the org's provider. The plan only
 * changes when the provider's signed webhook confirms payment (apply.ts),
 * never on the redirect back.
 */
export async function startPlanCheckout(
  db: ServiceSupabase,
  input: {
    org: Org;
    userId: string;
    email: string;
    plan: PaidPlan;
    origin: string;
    isFounder: boolean;
  },
  env: Env = parseEnv(),
): Promise<Result> {
  const { org, plan } = input;
  const provider = providerFor(org.market);
  const mode = billingMode(env, provider);
  if (mode === "off") return { ok: false, message: OFF };
  if (!canStartCheckout(env, mode, input.isFounder)) return { ok: false, message: TESTING };

  const { count } = await db
    .from("subscriptions")
    .select("id", { count: "exact", head: true })
    .eq("org_id", org.id)
    .in("status", [...LIVE_SUB_STATUSES]);
  if (count)
    return {
      ok: false,
      message: "You already have a paid plan. Use Manage billing to change or cancel it.",
    };

  const price = PLANS[plan].price[org.market];
  const { data: checkout, error } = await db
    .from("billing_checkouts")
    .insert({
      org_id: org.id,
      provider: mode === "mock" ? "mock" : provider,
      kind: "subscription",
      plan,
      amount_minor: price * 100,
      currency: org.currency,
      customer_email: input.email,
      created_by: input.userId,
    })
    .select("id")
    .single();
  if (error || !checkout)
    return { ok: false, message: "We couldn't start the checkout. Try again." };

  const back = `${input.origin}/${org.slug}/billing`;
  let url: string;
  try {
    if (mode === "mock") url = `${back}/test-checkout?c=${checkout.id}`;
    else if (provider === "stripe") {
      const { data: prior } = await db
        .from("subscriptions")
        .select("provider_customer_id")
        .eq("org_id", org.id)
        .eq("provider", "stripe")
        .not("provider_customer_id", "is", null)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      const s = await createStripeCheckout(env, {
        checkoutId: checkout.id,
        orgId: org.id,
        plan,
        customerId: prior?.provider_customer_id ?? null,
        customerEmail: input.email,
        successUrl: `${back}?checkout=${checkout.id}`,
        cancelUrl: `${back}?cancelled=1`,
      });
      url = s.url;
      await db
        .from("billing_checkouts")
        .update({ provider_ref: s.sessionId })
        .eq("id", checkout.id);
    } else {
      const s = await initializePaystack(env, {
        checkoutId: checkout.id,
        orgId: org.id,
        email: input.email,
        amountKobo: price * 100,
        planCode: paystackPlanFor(env, plan),
        kind: "subscription",
        callbackUrl: `${back}?checkout=${checkout.id}`,
      });
      url = s.url;
    }
  } catch (e) {
    console.error("[billing] checkout failed", e instanceof Error ? e.message : e);
    await db
      .from("billing_checkouts")
      .update({ status: "failed", error: "Provider error starting checkout" })
      .eq("id", checkout.id);
    return { ok: false, message: "The payment page didn't open. Please try again in a minute." };
  }

  await track(
    {
      name: "checkout_started",
      orgId: org.id,
      userId: input.userId,
      props: { provider, plan, mode },
    },
    db,
  );
  return { ok: true, url };
}

/** NG credit pack: a one-off Paystack payment for the price set in /admin. */
export async function startPackCheckout(
  db: ServiceSupabase,
  input: {
    org: Org & { plan: "free" | "growth" | "advanced" };
    userId: string;
    email: string;
    packId: string;
    origin: string;
    isFounder: boolean;
  },
  env: Env = parseEnv(),
): Promise<Result> {
  const { org } = input;
  if (!canBuyPacks(org))
    return { ok: false, message: "Credit packs aren't available for your account." };
  const pack = CREDIT_PACKS.find((p) => p.id === input.packId);
  const naira = (await packPrices(db))[input.packId];
  if (!pack || !naira) return { ok: false, message: "That credit pack isn't on sale right now." };
  const mode = packMode(env);
  if (mode === "off") return { ok: false, message: OFF };
  if (!canStartCheckout(env, mode, input.isFounder)) return { ok: false, message: TESTING };

  const { data: checkout, error } = await db
    .from("billing_checkouts")
    .insert({
      org_id: org.id,
      provider: mode === "mock" ? "mock" : "paystack",
      kind: "credit_pack",
      pack_id: pack.id,
      credits: pack.credits,
      amount_minor: naira * 100,
      currency: "NGN",
      customer_email: input.email,
      created_by: input.userId,
    })
    .select("id")
    .single();
  if (error || !checkout)
    return { ok: false, message: "We couldn't start the checkout. Try again." };

  const back = `${input.origin}/${org.slug}/billing`;
  let url: string;
  try {
    url =
      mode === "mock"
        ? `${back}/test-checkout?c=${checkout.id}`
        : (
            await initializePaystack(env, {
              checkoutId: checkout.id,
              orgId: org.id,
              email: input.email,
              amountKobo: naira * 100,
              kind: "credit_pack",
              callbackUrl: `${back}?checkout=${checkout.id}`,
            })
          ).url;
  } catch (e) {
    console.error("[billing] pack checkout failed", e instanceof Error ? e.message : e);
    await db
      .from("billing_checkouts")
      .update({ status: "failed", error: "Provider error starting checkout" })
      .eq("id", checkout.id);
    return { ok: false, message: "The payment page didn't open. Please try again in a minute." };
  }
  await track(
    {
      name: "checkout_started",
      orgId: org.id,
      userId: input.userId,
      props: { provider: "paystack", pack: pack.id, mode },
    },
    db,
  );
  return { ok: true, url };
}
