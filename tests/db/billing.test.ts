import { beforeAll, describe, expect, it } from "vitest";

import { processBillingEvent } from "@/lib/billing/apply";
import { normalisePaystackEvent, paystackEventId } from "@/lib/billing/paystack";
import { normaliseStripeEvent } from "@/lib/billing/stripe";
import type { ServiceSupabase } from "@/lib/db/service";
import { mockOutbox } from "@/lib/email/provider";
import { parseEnv } from "@/lib/env";

import { anonClient, createUserWithOrg, serviceClient } from "../support/supabase";

type Tenant = Awaited<ReturnType<typeof createUserWithOrg>>;
let db: ServiceSupabase;
const env = parseEnv({
  STRIPE_PRICE_GROWTH_GBP: "price_growth",
  STRIPE_PRICE_ADVANCED_GBP: "price_advanced",
  PAYSTACK_PLAN_GROWTH_NGN: "PLN_growth",
  PAYSTACK_PLAN_ADVANCED_NGN: "PLN_advanced",
});
let n = 0;
/** Provider ids are unique per run: the local database keeps rows between runs. */
const run = Date.now().toString(36);
const evt = () => `evt_test_${Date.now()}_${n++}`;

beforeAll(() => {
  db = serviceClient() as unknown as ServiceSupabase;
});

async function org(t: Tenant) {
  const { data } = await db
    .from("organizations")
    .select("plan, credit_balance_milli, market_locked, billing_flag")
    .eq("id", t.org.id)
    .single();
  return data!;
}

async function checkout(
  t: Tenant,
  row: { provider: "stripe" | "paystack" | "mock"; kind: "subscription" | "credit_pack" } & Record<
    string,
    unknown
  >,
) {
  const { data, error } = await db
    .from("billing_checkouts")
    .insert({
      org_id: t.org.id,
      currency: t.org.market === "UK" ? "GBP" : "NGN",
      amount_minor: 2900,
      customer_email: t.email,
      ...row,
    } as never)
    .select("id")
    .single();
  if (error) throw error;
  return data!.id as string;
}

async function events(t: Tenant, name: string) {
  const { data } = await db.from("events").select("props").eq("org_id", t.org.id).eq("name", name);
  return data ?? [];
}

describe("billing functions are server-only", () => {
  it("members can't change their own plan or credit themselves", async () => {
    const t = await createUserWithOrg("billrls", "UK");
    const plan = await t.client.rpc("apply_plan_change", {
      p_org: t.org.id,
      p_plan: "advanced",
      p_allowance: 1_000_000,
      p_period_end: new Date().toISOString(),
      p_old_allowance: 0,
    });
    expect(plan.error?.message).toMatch(/permission denied/);
    const pack = await t.client.rpc("complete_pack_purchase", {
      p_checkout: crypto.randomUUID(),
      p_provider: "paystack",
      p_provider_ref: "x",
      p_amount_minor: 1,
      p_currency: "NGN",
    });
    expect(pack.error?.message).toMatch(/permission denied/);
    const insert = await t.client
      .from("subscriptions")
      .insert({ org_id: t.org.id, provider: "stripe", plan: "advanced" });
    expect(insert.error).toBeTruthy();
    const anon = await anonClient().from("billing_events").select("id");
    expect(anon.data ?? []).toEqual([]);
    expect((await org(t)).plan).toBe("free");
  });
});

describe("Stripe subscription lifecycle (UK)", () => {
  it("activates on the signed webhook only, once, then handles a plan switch, a failed payment and a cancellation", async () => {
    const t = await createUserWithOrg("billuk", "UK");
    const other = await createUserWithOrg("billukother", "UK");
    const checkoutId = await checkout(t, {
      provider: "stripe",
      kind: "subscription",
      plan: "growth",
    });

    const completed = {
      id: evt(),
      type: "checkout.session.completed",
      data: {
        object: {
          mode: "subscription",
          payment_status: "paid",
          client_reference_id: checkoutId,
          metadata: { org_id: t.org.id, checkout_id: checkoutId, plan: "growth" },
          customer: `cus_123_${run}`,
          subscription: `sub_123_${run}`,
          customer_details: { email: t.email, address: { country: "GB" } },
        },
      },
    };
    const v = {
      provider: "stripe" as const,
      eventId: completed.id,
      type: completed.type,
      event: normaliseStripeEvent(env, completed),
    };
    expect(await processBillingEvent(db, v)).toEqual({ status: "processed", note: undefined });
    let o = await org(t);
    expect(o).toMatchObject({ plan: "growth", market_locked: true, billing_flag: null });
    expect(o.credit_balance_milli).toBe(250_000);
    expect(await events(t, "subscription_started")).toHaveLength(1);

    // Retried delivery: nothing happens twice.
    expect((await processBillingEvent(db, v)).status).toBe("duplicate");
    expect(await events(t, "subscription_started")).toHaveLength(1);

    // A checkout that names another business's org is refused and recorded.
    const forged = {
      ...completed,
      id: evt(),
      data: {
        object: {
          ...completed.data.object,
          metadata: { org_id: other.org.id, checkout_id: checkoutId, plan: "growth" },
        },
      },
    };
    const r = await processBillingEvent(db, {
      provider: "stripe",
      eventId: forged.id,
      type: forged.type,
      event: normaliseStripeEvent(env, forged),
    });
    expect(r.note).toMatch(/different organisation/);
    expect((await org(other)).plan).toBe("free");

    // Switch to Advanced in the portal.
    const updated = {
      id: evt(),
      type: "customer.subscription.updated",
      data: {
        object: {
          id: `sub_123_${run}`,
          customer: `cus_123_${run}`,
          status: "active",
          cancel_at_period_end: false,
          cancel_at: null,
          items: {
            data: [
              {
                price: { id: "price_advanced" },
                current_period_end: Date.now() / 1000 + 20 * 86400,
              },
            ],
          },
        },
      },
    };
    await processBillingEvent(db, {
      provider: "stripe",
      eventId: updated.id,
      type: updated.type,
      event: normaliseStripeEvent(env, updated),
    });
    o = await org(t);
    expect(o.plan).toBe("advanced");
    expect(o.credit_balance_milli).toBe(1_000_000);

    // Payment fails: still Advanced, marked past due, the owner gets an email.
    const before = mockOutbox.length;
    const failed = {
      id: evt(),
      type: "invoice.payment_failed",
      data: {
        object: {
          customer: `cus_123_${run}`,
          hosted_invoice_url: "https://invoice.stripe.com/i/test",
          next_payment_attempt: Date.now() / 1000 + 3 * 86400,
          parent: { subscription_details: { subscription: `sub_123_${run}` } },
        },
      },
    };
    await processBillingEvent(db, {
      provider: "stripe",
      eventId: failed.id,
      type: failed.type,
      event: normaliseStripeEvent(env, failed),
    });
    expect((await org(t)).plan).toBe("advanced");
    const { data: sub } = await db
      .from("subscriptions")
      .select("status")
      .eq("provider_sub_id", `sub_123_${run}`)
      .single();
    expect(sub?.status).toBe("past_due");
    const mail = mockOutbox.slice(before).filter((m) => m.to === t.email);
    expect(mail).toHaveLength(1);
    expect(mail[0]!.subject).toMatch(/didn't go through/);
    expect(mail[0]!.text).toContain("https://invoice.stripe.com/i/test");

    // Cancelled: back to Free, nothing deleted, the owner is told.
    const deleted = {
      id: evt(),
      type: "customer.subscription.deleted",
      data: { object: { id: `sub_123_${run}`, customer: `cus_123_${run}` } },
    };
    await processBillingEvent(db, {
      provider: "stripe",
      eventId: deleted.id,
      type: deleted.type,
      event: normaliseStripeEvent(env, deleted),
    });
    expect((await org(t)).plan).toBe("free");
    expect(await events(t, "subscription_cancelled")).toHaveLength(1);
    expect(mockOutbox.slice(before).some((m) => /now on the Free plan/.test(m.subject))).toBe(true);
  });

  it("flags a payment from outside the declared market without blocking it", async () => {
    const t = await createUserWithOrg("billflag", "UK");
    const checkoutId = await checkout(t, {
      provider: "stripe",
      kind: "subscription",
      plan: "growth",
    });
    const e = {
      id: evt(),
      type: "checkout.session.completed",
      data: {
        object: {
          mode: "subscription",
          payment_status: "paid",
          client_reference_id: checkoutId,
          metadata: { org_id: t.org.id, checkout_id: checkoutId, plan: "growth" },
          customer: `cus_flag_${run}`,
          subscription: `sub_flag_${run}`,
          customer_details: { address: { country: "US" } },
        },
      },
    };
    await processBillingEvent(db, {
      provider: "stripe",
      eventId: e.id,
      type: e.type,
      event: normaliseStripeEvent(env, e),
    });
    expect(await org(t)).toMatchObject({
      plan: "growth",
      billing_flag: "Paid from US; registered as UK",
    });
  });

  it("an unknown checkout changes nothing", async () => {
    const e = {
      id: evt(),
      type: "checkout.session.completed",
      data: {
        object: {
          mode: "subscription",
          payment_status: "paid",
          client_reference_id: crypto.randomUUID(),
          metadata: {},
        },
      },
    };
    const r = await processBillingEvent(db, {
      provider: "stripe",
      eventId: e.id,
      type: e.type,
      event: normaliseStripeEvent(env, e),
    });
    expect(r.note).toMatch(/unknown checkout/);
    const { data } = await db
      .from("billing_events")
      .select("processed_at, error")
      .eq("event_id", e.id)
      .single();
    expect(data?.processed_at).toBeTruthy();
    expect(data?.error).toMatch(/unknown checkout/);
  });
});

/** Official sample shape (Paystack dev CLI) with our metadata. */
function paystackCharge(over: Record<string, unknown>) {
  return {
    event: "charge.success",
    data: {
      id: Math.floor(Math.random() * 1e9),
      domain: "test",
      status: "success",
      reference: `ref_${n++}`,
      amount: 1_500_000,
      currency: "NGN",
      channel: "card",
      metadata: 0,
      customer: { email: "x@example.com", customer_code: `CUS_ng1_${run}` },
      authorization: { country_code: "NG" },
      plan: {},
      ...over,
    },
  };
}

async function deliverPaystack(body: unknown) {
  const raw = JSON.stringify(body);
  return processBillingEvent(db, {
    provider: "paystack",
    eventId: paystackEventId(raw),
    type: (body as { event: string }).event,
    event: normalisePaystackEvent(env, body as Record<string, unknown>),
  });
}

describe("Paystack (NG)", () => {
  it("subscribes, links the subscription, renews and cancels", async () => {
    const t = await createUserWithOrg("billng", "NG");
    const checkoutId = await checkout(t, {
      provider: "paystack",
      kind: "subscription",
      plan: "growth",
      amount_minor: 1_500_000,
    });
    const first = paystackCharge({
      reference: checkoutId,
      metadata: JSON.stringify({ org_id: t.org.id, checkout_id: checkoutId, kind: "subscription" }),
      customer: { email: t.email, customer_code: `CUS_ng1_${run}` },
      plan: { plan_code: "PLN_growth" },
    });
    await deliverPaystack(first);
    expect(await org(t)).toMatchObject({ plan: "growth", market_locked: true });

    await deliverPaystack({
      event: "subscription.create",
      data: {
        status: "active",
        subscription_code: `SUB_ng1_${run}`,
        next_payment_date: new Date(Date.now() + 30 * 86400_000).toISOString(),
        plan: { plan_code: "PLN_growth" },
        customer: { email: t.email, customer_code: `CUS_ng1_${run}` },
      },
    });
    const { data: sub } = await db
      .from("subscriptions")
      .select("provider_sub_id, status")
      .eq("org_id", t.org.id)
      .single();
    expect(sub).toEqual({ provider_sub_id: `SUB_ng1_${run}`, status: "active" });

    // Spend some credits. The renewal payment keeps the plan going but doesn't grant by
    // itself; the new period's allowance arrives once, when the period rolls over.
    await db.from("organizations").update({ credit_balance_milli: 1000 }).eq("id", t.org.id);
    await deliverPaystack(
      paystackCharge({
        customer: { email: t.email, customer_code: `CUS_ng1_${run}` },
        plan: { plan_code: "PLN_growth" },
      }),
    );
    expect((await org(t)).credit_balance_milli).toBe(1000);
    await db
      .from("organizations")
      .update({
        plan_period_start: new Date(Date.now() - 31 * 86_400_000).toISOString(),
        plan_period_end: new Date(Date.now() - 1000).toISOString(),
        credits_granted_for: new Date(Date.now() - 31 * 86_400_000).toISOString(),
      })
      .eq("id", t.org.id);
    await db.rpc("ensure_credit_grant", { p_org: t.org.id, p_allowance: 250_000 });
    expect((await org(t)).credit_balance_milli).toBe(250_000);
    expect(await events(t, "subscription_started")).toHaveLength(1);

    await deliverPaystack({
      event: "subscription.disable",
      data: {
        subscription_code: `SUB_ng1_${run}`,
        status: "complete",
        customer: { customer_code: `CUS_ng1_${run}` },
      },
    });
    expect((await org(t)).plan).toBe("free");
  });

  it("credits a pack once, for the right amount only", async () => {
    const t = await createUserWithOrg("billpack", "NG");
    const start = (await org(t)).credit_balance_milli;
    const id = await checkout(t, {
      provider: "paystack",
      kind: "credit_pack",
      pack_id: "ng-50",
      credits: 50,
      amount_minor: 250_000,
    });
    const paid = paystackCharge({
      reference: id,
      amount: 250_000,
      metadata: { org_id: t.org.id, checkout_id: id, kind: "credit_pack" },
    });
    await deliverPaystack(paid);
    expect((await org(t)).credit_balance_milli).toBe(start + 50_000);
    expect(await events(t, "credit_pack_purchased")).toHaveLength(1);
    const { data: ledger } = await db
      .from("credit_ledger")
      .select("delta, reason")
      .eq("org_id", t.org.id)
      .eq("reason", "pack_purchase");
    expect(ledger).toEqual([{ delta: 50_000, reason: "pack_purchase" }]);

    // Same delivery again, and a different event for the same checkout: still credited once.
    expect((await deliverPaystack(paid)).status).toBe("duplicate");
    await deliverPaystack({ ...paid, data: { ...paid.data, id: 42 } });
    expect((await org(t)).credit_balance_milli).toBe(start + 50_000);

    // Underpaid: nothing credited, the checkout is marked failed for review.
    const id2 = await checkout(t, {
      provider: "paystack",
      kind: "credit_pack",
      pack_id: "ng-150",
      credits: 150,
      amount_minor: 600_000,
    });
    const r = await deliverPaystack(
      paystackCharge({
        reference: id2,
        amount: 100,
        metadata: { org_id: t.org.id, checkout_id: id2, kind: "credit_pack" },
      }),
    );
    expect(r.note).toMatch(/amount_mismatch/);
    expect((await org(t)).credit_balance_milli).toBe(start + 50_000);
    const { data: c2 } = await db.from("billing_checkouts").select("status").eq("id", id2).single();
    expect(c2?.status).toBe("failed");

    // Members can see their own checkouts; other businesses can't.
    const stranger = await createUserWithOrg("billstranger", "NG");
    expect((await t.client.from("billing_checkouts").select("id").eq("id", id)).data).toHaveLength(
      1,
    );
    expect(
      (await stranger.client.from("billing_checkouts").select("id").eq("id", id)).data,
    ).toEqual([]);
  });

  it("a delivery already being handled is not processed twice", async () => {
    const t = await createUserWithOrg("billbusy", "NG");
    const body = paystackCharge({
      metadata: { kind: "credit_pack", checkout_id: crypto.randomUUID() },
    });
    const raw = JSON.stringify(body);
    await db.from("billing_events").insert({
      provider: "paystack",
      event_id: paystackEventId(raw),
      type: "charge.success",
      claimed_at: new Date().toISOString(),
    });
    expect((await deliverPaystack(body)).status).toBe("busy");
    expect((await org(t)).plan).toBe("free");
  });
});

describe("safety nets", () => {
  it("ends a plan that has stayed unpaid past the grace period, and a later payment restores it", async () => {
    const t = await createUserWithOrg("billgrace", "NG");
    const subCode = `SUB_grace_${run}`;
    const cus = `CUS_grace_${run}`;
    await db.from("subscriptions").insert({
      org_id: t.org.id,
      provider: "paystack",
      provider_sub_id: subCode,
      provider_customer_id: cus,
      plan: "growth",
      status: "past_due",
      last_payment_failed_at: new Date(Date.now() - 13 * 86_400_000).toISOString(),
    });
    await db.rpc("apply_plan_change", {
      p_org: t.org.id,
      p_plan: "growth",
      p_allowance: 250_000,
      p_period_end: new Date(Date.now() + 86_400_000).toISOString(),
      p_old_allowance: 10_000,
    });
    const { endExpiredGracePeriods } = await import("@/lib/billing/housekeeping");
    // 13 days: still within grace.
    await endExpiredGracePeriods(db);
    expect((await org(t)).plan).toBe("growth");
    // 15 days: the plan ends, the owner is told.
    await endExpiredGracePeriods(db, new Date(Date.now() + 2 * 86_400_000));
    expect((await org(t)).plan).toBe("free");
    expect(await events(t, "subscription_cancelled")).toHaveLength(1);
    // Paystack eventually charges the card: the plan comes back as a renewal.
    await deliverPaystack(
      paystackCharge({
        customer: { email: t.email, customer_code: cus },
        plan: { plan_code: "PLN_growth" },
      }),
    );
    expect((await org(t)).plan).toBe("growth");
  });

  it("flags a second paid subscription for the same business", async () => {
    const t = await createUserWithOrg("billdouble", "UK");
    const pay = async (i: number) => {
      const checkoutId = await checkout(t, {
        provider: "stripe",
        kind: "subscription",
        plan: "growth",
      });
      const e = {
        id: evt(),
        type: "checkout.session.completed",
        data: {
          object: {
            mode: "subscription",
            payment_status: "paid",
            client_reference_id: checkoutId,
            metadata: { org_id: t.org.id, checkout_id: checkoutId, plan: "growth" },
            customer: `cus_double_${run}_${i}`,
            subscription: `sub_double_${run}_${i}`,
          },
        },
      };
      return processBillingEvent(db, {
        provider: "stripe",
        eventId: e.id,
        type: e.type,
        event: normaliseStripeEvent(env, e),
      });
    };
    expect((await pay(1)).note).toBeUndefined();
    expect((await pay(2)).note).toMatch(/double payment/);
  });
});

describe("review fixes", () => {
  it("one owner, two Nigerian businesses, one Paystack customer code: both upgrade", async () => {
    const a = await createUserWithOrg("billsharea", "NG");
    const b = await createUserWithOrg("billshareb", "NG");
    const cus = `CUS_shared_${run}`;
    for (const t of [a, b]) {
      const id = await checkout(t, {
        provider: "paystack",
        kind: "subscription",
        plan: "growth",
        amount_minor: 1_500_000,
      });
      const r = await deliverPaystack(
        paystackCharge({
          reference: id,
          metadata: { org_id: t.org.id, checkout_id: id, kind: "subscription" },
          customer: { email: "owner@example.com", customer_code: cus },
          plan: { plan_code: "PLN_growth" },
        }),
      );
      expect(r.note).toBeUndefined();
      expect((await org(t)).plan).toBe("growth");
    }
  });

  it("a re-subscribe gets a fresh row and its new subscription code", async () => {
    const t = await createUserWithOrg("billresub", "NG");
    const cus = `CUS_resub_${run}`;
    const subscribe = async (code: string) => {
      const id = await checkout(t, {
        provider: "paystack",
        kind: "subscription",
        plan: "growth",
        amount_minor: 1_500_000,
      });
      await deliverPaystack(
        paystackCharge({
          reference: id,
          metadata: { org_id: t.org.id, checkout_id: id, kind: "subscription" },
          customer: { email: t.email, customer_code: cus },
          plan: { plan_code: "PLN_growth" },
        }),
      );
      await deliverPaystack({
        event: "subscription.create",
        data: {
          subscription_code: code,
          next_payment_date: new Date(Date.now() + 30 * 86_400_000).toISOString(),
          plan: { plan_code: "PLN_growth" },
          customer: { email: t.email, customer_code: cus },
        },
      });
    };
    await subscribe(`SUB_old_${run}`);
    await deliverPaystack({
      event: "subscription.disable",
      data: { subscription_code: `SUB_old_${run}`, customer: { customer_code: cus } },
    });
    expect((await org(t)).plan).toBe("free");
    await subscribe(`SUB_new_${run}`);
    expect((await org(t)).plan).toBe("growth");
    const { data } = await db
      .from("subscriptions")
      .select("provider_sub_id, status")
      .eq("org_id", t.org.id)
      .order("created_at");
    expect(data).toEqual([
      { provider_sub_id: `SUB_old_${run}`, status: "cancelled" },
      { provider_sub_id: `SUB_new_${run}`, status: "active" },
    ]);
  });

  it("retries don't restart the grace clock, and a late failure can't revive an ended plan", async () => {
    const t = await createUserWithOrg("billretry", "UK");
    const sub = `sub_retry_${run}`;
    const first = new Date(Date.now() - 10 * 86_400_000).toISOString();
    await db.from("subscriptions").insert({
      org_id: t.org.id,
      provider: "stripe",
      provider_sub_id: sub,
      plan: "growth",
      status: "past_due",
      last_payment_failed_at: first,
    });
    const fail = () => {
      const e = {
        id: evt(),
        type: "invoice.payment_failed",
        data: { object: { parent: { subscription_details: { subscription: sub } } } },
      };
      return processBillingEvent(db, {
        provider: "stripe",
        eventId: e.id,
        type: e.type,
        event: normaliseStripeEvent(env, e),
      });
    };
    await fail();
    const { data: row } = await db
      .from("subscriptions")
      .select("last_payment_failed_at")
      .eq("provider_sub_id", sub)
      .single();
    expect(new Date(row!.last_payment_failed_at!).toISOString()).toBe(first);

    await db.from("subscriptions").update({ status: "cancelled" }).eq("provider_sub_id", sub);
    expect((await fail()).note).toMatch(/already ended/);
    const { data: after } = await db
      .from("subscriptions")
      .select("status")
      .eq("provider_sub_id", sub)
      .single();
    expect(after?.status).toBe("cancelled");
  });
});

describe("credits can't be gamed, and paid packs are never lost", () => {
  it("switching plans back and forth grants an upgrade's difference only once a period", async () => {
    const t = await createUserWithOrg("billswitch", "UK");
    const sub = `sub_switch_${run}`;
    const checkoutId = await checkout(t, {
      provider: "stripe",
      kind: "subscription",
      plan: "advanced",
    });
    const done = {
      id: evt(),
      type: "checkout.session.completed",
      data: {
        object: {
          mode: "subscription",
          payment_status: "paid",
          client_reference_id: checkoutId,
          metadata: { org_id: t.org.id, checkout_id: checkoutId, plan: "advanced" },
          customer: `cus_switch_${run}`,
          subscription: sub,
        },
      },
    };
    await processBillingEvent(db, {
      provider: "stripe",
      eventId: done.id,
      type: done.type,
      event: normaliseStripeEvent(env, done),
    });
    expect((await org(t)).credit_balance_milli).toBe(1_000_000);
    // Spend everything, then switch Advanced → Growth → Advanced → Growth → Advanced.
    await db.from("organizations").update({ credit_balance_milli: 0 }).eq("id", t.org.id);
    for (const price of ["price_growth", "price_advanced", "price_growth", "price_advanced"]) {
      const e = {
        id: evt(),
        type: "customer.subscription.updated",
        data: {
          object: {
            id: sub,
            status: "active",
            items: { data: [{ price: { id: price } }] },
          },
        },
      };
      await processBillingEvent(db, {
        provider: "stripe",
        eventId: e.id,
        type: e.type,
        event: normaliseStripeEvent(env, e),
      });
    }
    // One upgrade difference (1,000 − 250 credits) in this period, not two.
    expect(await org(t)).toMatchObject({ plan: "advanced", credit_balance_milli: 750_000 });
  });

  it("pack credits survive the monthly top-up; the allowance is spent first", async () => {
    const t = await createUserWithOrg("billkeep", "NG");
    // Free NG allowance 10 credits. Spend it all, then buy 50.
    await db.from("organizations").update({ credit_balance_milli: 0 }).eq("id", t.org.id);
    const id = await checkout(t, {
      provider: "paystack",
      kind: "credit_pack",
      pack_id: "ng-50",
      credits: 50,
      amount_minor: 250_000,
    });
    await deliverPaystack(
      paystackCharge({
        reference: id,
        amount: 250_000,
        metadata: { org_id: t.org.id, checkout_id: id, kind: "credit_pack" },
      }),
    );
    const rollover = async () => {
      await db
        .from("organizations")
        .update({
          // A whole month ago, as if it has run its course.
          plan_period_start: new Date(Date.now() - 31 * 86_400_000).toISOString(),
          plan_period_end: new Date(Date.now() - 1000).toISOString(),
          credits_granted_for: new Date(Date.now() - 31 * 86_400_000).toISOString(),
        })
        .eq("id", t.org.id);
      await db.rpc("ensure_credit_grant", { p_org: t.org.id, p_allowance: 10_000 });
      const { data } = await db
        .from("organizations")
        .select("credit_balance_milli, pack_balance_milli")
        .eq("id", t.org.id)
        .single();
      return data!;
    };
    // New month: the 10-credit allowance comes on top of the 50 bought.
    expect(await rollover()).toEqual({ credit_balance_milli: 60_000, pack_balance_milli: 50_000 });
    // Spend 25: 10 from the allowance, 15 from the pack. Next month: 10 + 35.
    await db.from("organizations").update({ credit_balance_milli: 35_000 }).eq("id", t.org.id);
    expect(await rollover()).toEqual({ credit_balance_milli: 45_000, pack_balance_milli: 35_000 });
  });
});
