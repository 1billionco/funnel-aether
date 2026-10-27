import { describe, expect, it } from "vitest";

import { compose } from "@/lib/billing/emails";
import { billingMode, canStartCheckout, packMode, providerFor } from "@/lib/billing/mode";
import {
  normalisePaystackEvent,
  paystackEventId,
  signPaystackPayload,
  verifyPaystackSignature,
} from "@/lib/billing/paystack";
import {
  normaliseStripeEvent,
  signStripePayload,
  stripeForm,
  verifyStripeSignature,
} from "@/lib/billing/stripe";
import { canBuyPacks } from "@/lib/credits/plans";
import { parseEnv } from "@/lib/env";

const env = parseEnv({
  STRIPE_PRICE_GROWTH_GBP: "price_growth",
  STRIPE_PRICE_ADVANCED_GBP: "price_advanced",
  PAYSTACK_PLAN_GROWTH_NGN: "PLN_growth",
  PAYSTACK_PLAN_ADVANCED_NGN: "PLN_advanced",
});

describe("Stripe webhook signatures", () => {
  const secret = "whsec_test_secret";
  const body = JSON.stringify({ id: "evt_1", type: "invoice.paid" });
  const now = 1_800_000_000_000;
  const t = Math.floor(now / 1000);

  it("accepts a correctly signed, fresh event", () => {
    expect(() =>
      verifyStripeSignature(body, signStripePayload(body, secret, t), secret, now),
    ).not.toThrow();
  });
  it("accepts when one of several v1 signatures matches (secret rotation)", () => {
    const good = signStripePayload(body, secret, t).split(",")[1];
    expect(() =>
      verifyStripeSignature(body, `t=${t},v1=deadbeef,${good}`, secret, now),
    ).not.toThrow();
  });
  it("rejects a changed body, a wrong secret, an old timestamp, or no header", () => {
    const header = signStripePayload(body, secret, t);
    expect(() => verifyStripeSignature(body + " ", header, secret, now)).toThrow();
    expect(() => verifyStripeSignature(body, header, "whsec_other", now)).toThrow();
    expect(() => verifyStripeSignature(body, header, secret, now + 301_000)).toThrow(/too old/);
    expect(() => verifyStripeSignature(body, null, secret, now)).toThrow();
    expect(() => verifyStripeSignature(body, header, undefined, now)).toThrow(/not set/);
  });
});

describe("Paystack webhook signatures", () => {
  const key = "sk_test_abc";
  // Same algorithm as Paystack's official dev CLI: hex HMAC-SHA512 of the body with the secret key.
  const body = JSON.stringify({ event: "charge.success", data: { reference: "r1" } });
  it("accepts the right signature (any case) and rejects anything else", () => {
    const sig = signPaystackPayload(body, key);
    expect(sig).toMatch(/^[0-9a-f]{128}$/);
    expect(() => verifyPaystackSignature(body, sig, key)).not.toThrow();
    expect(() => verifyPaystackSignature(body, sig.toUpperCase(), key)).not.toThrow();
    expect(() => verifyPaystackSignature(body + "x", sig, key)).toThrow();
    expect(() => verifyPaystackSignature(body, sig, "sk_test_other")).toThrow();
    expect(() => verifyPaystackSignature(body, null, key)).toThrow();
  });
  it("derives a stable id from the body, so retries are recognised", () => {
    expect(paystackEventId(body)).toBe(paystackEventId(body));
    expect(paystackEventId(body)).not.toBe(paystackEventId(body + " "));
  });
});

describe("Stripe requests and events", () => {
  it("form-encodes nested params the way Stripe expects", () => {
    expect(
      stripeForm({
        mode: "subscription",
        line_items: [{ price: "price_1", quantity: 1 }],
        metadata: { org_id: "o" },
        skip: undefined,
      }),
    ).toBe(
      "mode=subscription&line_items%5B0%5D%5Bprice%5D=price_1&line_items%5B0%5D%5Bquantity%5D=1&metadata%5Borg_id%5D=o",
    );
  });

  it("maps subscription statuses and plans from the price", () => {
    const sub = (status: string, cancelAtPeriodEnd = false, price = "price_growth") =>
      normaliseStripeEvent(env, {
        type: "customer.subscription.updated",
        data: {
          object: {
            id: "sub_1",
            status,
            cancel_at_period_end: cancelAtPeriodEnd,
            items: { data: [{ price: { id: price }, current_period_end: 1_900_000_000 }] },
          },
        },
      });
    expect(sub("active")).toMatchObject({ status: "active", plan: "growth" });
    expect(sub("active", true)).toMatchObject({ status: "non_renewing" });
    expect(sub("past_due")).toMatchObject({ status: "past_due" });
    expect(sub("unpaid")).toMatchObject({ status: "past_due" });
    expect(sub("canceled")).toMatchObject({ status: "cancelled" });
    expect(sub("active", false, "price_advanced")).toMatchObject({ plan: "advanced" });
    expect(sub("active", false, "price_unknown")).toMatchObject({ plan: null });
    expect(sub("active")).toMatchObject({ periodEnd: new Date(1_900_000_000_000) });
  });

  it("only renews on a subscription cycle invoice, and ignores unpaid or other checkouts", () => {
    const invoice = (billing_reason: string) =>
      normaliseStripeEvent(env, {
        type: "invoice.paid",
        data: {
          object: {
            billing_reason,
            parent: { subscription_details: { subscription: "sub_1" } },
            lines: { data: [{ period: { end: 1_900_000_000 } }] },
          },
        },
      });
    expect(invoice("subscription_cycle")).toMatchObject({
      kind: "subscription_renewed",
      subscriptionId: "sub_1",
    });
    expect(invoice("subscription_create").kind).toBe("ignored");
    const checkout = (o: Record<string, unknown>) =>
      normaliseStripeEvent(env, { type: "checkout.session.completed", data: { object: o } });
    expect(checkout({ mode: "payment", payment_status: "paid" }).kind).toBe("ignored");
    expect(checkout({ mode: "subscription", payment_status: "unpaid" }).kind).toBe("ignored");
    expect(normaliseStripeEvent(env, { type: "charge.refunded", data: { object: {} } }).kind).toBe(
      "ignored",
    );
  });
});

describe("Paystack events (official sample shapes)", () => {
  it("ignores a plain charge that isn't ours", () => {
    // Paystack's sample charge.success: metadata 0 and an empty plan.
    expect(
      normalisePaystackEvent(env, {
        event: "charge.success",
        data: {
          status: "success",
          reference: "qTPrJoy9Bx",
          amount: 10000,
          currency: "NGN",
          metadata: 0,
          customer: { customer_code: "CUS_qo38as2hpsgk2r0" },
          authorization: { country_code: "NG" },
          plan: {},
        },
      }).kind,
    ).toBe("ignored");
  });

  it("reads a pack payment, a first subscription payment and a renewal", () => {
    const pack = normalisePaystackEvent(env, {
      event: "charge.success",
      data: {
        status: "success",
        reference: "c1",
        amount: 500000,
        currency: "NGN",
        metadata: JSON.stringify({ kind: "credit_pack", checkout_id: "c1" }),
        authorization: { country_code: "ng" },
      },
    });
    expect(pack).toEqual({
      kind: "pack_paid",
      checkoutId: "c1",
      providerRef: "c1",
      amountMinor: 500000,
      currency: "NGN",
      country: "NG",
    });
    const first = normalisePaystackEvent(env, {
      event: "charge.success",
      data: {
        status: "success",
        metadata: { checkout_id: "c2", org_id: "o2", kind: "subscription" },
        plan: { plan_code: "PLN_advanced" },
        customer: { customer_code: "CUS_1", email: "a@b.c" },
      },
    });
    expect(first).toMatchObject({
      kind: "subscription_active",
      plan: "advanced",
      checkoutId: "c2",
    });
    const renewal = normalisePaystackEvent(env, {
      event: "charge.success",
      data: {
        status: "success",
        metadata: "",
        plan: { plan_code: "PLN_growth" },
        customer: { customer_code: "CUS_1" },
      },
    });
    expect(renewal).toMatchObject({ kind: "subscription_renewed", customerId: "CUS_1" });
  });

  it("reads subscription create, not-renew and disable", () => {
    expect(
      normalisePaystackEvent(env, {
        event: "subscription.create",
        data: {
          subscription_code: "SUB_vsyqdmlzble3uii",
          next_payment_date: "2016-05-19T07:00:00.000Z",
          plan: { plan_code: "PLN_growth" },
          customer: { customer_code: "CUS_xnxdt6s1zg1f4nx", email: "bojack@horsinaround.com" },
        },
      }),
    ).toMatchObject({
      kind: "subscription_updated",
      subscriptionId: "SUB_vsyqdmlzble3uii",
      plan: "growth",
      status: "active",
    });
    expect(
      normalisePaystackEvent(env, {
        event: "subscription.not_renew",
        data: { subscription_code: "S" },
      }),
    ).toMatchObject({ status: "non_renewing" });
    expect(
      normalisePaystackEvent(env, {
        event: "subscription.disable",
        data: { subscription_code: "S" },
      }),
    ).toMatchObject({ kind: "subscription_ended", subscriptionId: "S" });
  });
});

describe("payment modes", () => {
  it("routes UK to Stripe and Nigeria to Paystack", () => {
    expect(providerFor("UK")).toBe("stripe");
    expect(providerFor("NG")).toBe("paystack");
  });
  it("is off without keys, test with test keys, live with live keys", () => {
    expect(billingMode(parseEnv({}), "stripe")).toBe("off");
    const stripe = {
      STRIPE_PRICE_GROWTH_GBP: "p1",
      STRIPE_PRICE_ADVANCED_GBP: "p2",
      STRIPE_WEBHOOK_SECRET: "whsec_x",
    };
    expect(billingMode(parseEnv({ ...stripe, STRIPE_SECRET_KEY: "sk_test_x" }), "stripe")).toBe(
      "test",
    );
    expect(billingMode(parseEnv({ ...stripe, STRIPE_SECRET_KEY: "sk_live_x" }), "stripe")).toBe(
      "live",
    );
    // Without the webhook secret, payments would never switch plans on: stay off.
    expect(
      billingMode(
        parseEnv({ ...stripe, STRIPE_WEBHOOK_SECRET: "", STRIPE_SECRET_KEY: "sk_test_x" }),
        "stripe",
      ),
    ).toBe("off");
    // A key without prices isn't enough to sell plans.
    expect(billingMode(parseEnv({ STRIPE_SECRET_KEY: "sk_test_x" }), "stripe")).toBe("off");
    expect(packMode(parseEnv({ PAYSTACK_SECRET_KEY: "sk_test_x" }))).toBe("test");
  });
  it("only allows the fake checkout locally, never against a hosted database", () => {
    const local = { BILLING_MOCK: "1", NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321" };
    expect(billingMode(parseEnv(local), "stripe")).toBe("mock");
    expect(packMode(parseEnv(local))).toBe("mock");
    const hosted = { BILLING_MOCK: "1", NEXT_PUBLIC_SUPABASE_URL: "https://abc.supabase.co" };
    expect(billingMode(parseEnv(hosted), "stripe")).toBe("off");
    expect(packMode(parseEnv(hosted))).toBe("off");
  });
  it("on a hosted site, test-mode checkout is for founders only (no free plans via test cards)", () => {
    const hosted = parseEnv({ NEXT_PUBLIC_SUPABASE_URL: "https://abc.supabase.co" });
    const local = parseEnv({ NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321" });
    expect(canStartCheckout(hosted, "test", false)).toBe(false);
    expect(canStartCheckout(hosted, "test", true)).toBe(true);
    expect(canStartCheckout(local, "test", false)).toBe(true);
    expect(canStartCheckout(hosted, "live", false)).toBe(true);
    expect(canStartCheckout(hosted, "off", true)).toBe(false);
  });
  it("sells credit packs to Nigerian businesses only", () => {
    expect(canBuyPacks({ plan: "free", market: "NG" })).toBe(true);
    expect(canBuyPacks({ plan: "growth", market: "UK" })).toBe(false);
  });
});

describe("billing emails", () => {
  it("escapes the business name and keeps the reassurance", () => {
    const m = compose("payment_failed", "<b>Bad & Co</b>", "https://app.test/x/billing", {
      nextAttempt: new Date("2026-11-03T00:00:00Z"),
    });
    expect(m.html).not.toContain("<b>Bad");
    expect(m.html).toContain("&lt;b&gt;Bad &amp; Co&lt;/b&gt;");
    expect(m.text).toContain("3 November");
    expect(m.text).toContain("You won't lose your leads");
    expect(compose("plan_ended", "Acme", "https://app.test/a/billing", {}).subject).toBe(
      "Acme is now on the Free plan",
    );
  });
});
