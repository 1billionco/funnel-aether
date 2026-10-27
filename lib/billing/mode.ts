import type { Env } from "../env";

export type BillingMode = "live" | "test" | "mock" | "off";
export type PaymentProviderName = "stripe" | "paystack";

/** Geo-fence (spec §5): Stripe for UK businesses in GBP, Paystack for Nigerian ones in NGN. */
export function providerFor(market: "UK" | "NG"): PaymentProviderName {
  return market === "UK" ? "stripe" : "paystack";
}

export function isLocalDatabase(env: Env) {
  try {
    const host = new URL(env.NEXT_PUBLIC_SUPABASE_URL ?? "").hostname;
    return host === "127.0.0.1" || host === "localhost";
  } catch {
    return false;
  }
}

/**
 * How payments run for a provider:
 * - live / test: real provider, chosen by the key (sk_live_ vs sk_test_);
 * - mock: a fake in-app checkout for local testing, only with BILLING_MOCK=1
 *   AND a local database, so it can never hand out free upgrades on a hosted site;
 * - off: not configured; checkout buttons explain that payments aren't on yet.
 */
export function billingMode(env: Env, provider: PaymentProviderName): BillingMode {
  const configured =
    provider === "stripe"
      ? // Without the webhook secret, payments would succeed but plans would never switch on.
        !!(
          env.STRIPE_SECRET_KEY &&
          env.STRIPE_WEBHOOK_SECRET &&
          env.STRIPE_PRICE_GROWTH_GBP &&
          env.STRIPE_PRICE_ADVANCED_GBP
        )
      : !!(
          env.PAYSTACK_SECRET_KEY &&
          env.PAYSTACK_PLAN_GROWTH_NGN &&
          env.PAYSTACK_PLAN_ADVANCED_NGN
        );
  if (configured) {
    const key = provider === "stripe" ? env.STRIPE_SECRET_KEY : env.PAYSTACK_SECRET_KEY;
    return key!.startsWith("sk_live_") ? "live" : "test";
  }
  if (env.BILLING_MOCK === "1" && isLocalDatabase(env)) return "mock";
  return "off";
}

/** Credit packs are one-off Paystack payments: they need the key but no plan codes. */
export function packMode(env: Env): BillingMode {
  if (env.PAYSTACK_SECRET_KEY)
    return env.PAYSTACK_SECRET_KEY.startsWith("sk_live_") ? "live" : "test";
  if (env.BILLING_MOCK === "1" && isLocalDatabase(env)) return "mock";
  return "off";
}

/**
 * Test keys move no real money but grant real plans and real AI credits, so on
 * a hosted site only founder admins may use test checkout (D-068). Locally,
 * anyone can; live mode and the local fake checkout are unaffected.
 */
export function canStartCheckout(env: Env, mode: BillingMode, isFounder: boolean) {
  if (mode === "off") return false;
  if (mode === "test") return isFounder || isLocalDatabase(env);
  return true;
}
