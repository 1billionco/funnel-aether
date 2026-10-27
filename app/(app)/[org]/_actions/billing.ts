"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";

import { track } from "@/lib/analytics/events";
import { processBillingEvent } from "@/lib/billing/apply";
import { LIVE_SUB_STATUSES, startPackCheckout, startPlanCheckout } from "@/lib/billing/checkout";
import { billingMode, packMode, providerFor } from "@/lib/billing/mode";
import { paystackManageLink } from "@/lib/billing/paystack";
import { createStripePortal } from "@/lib/billing/stripe";
import { isFounderAdmin, requireOrg } from "@/lib/auth/session";
import { CREDIT_PACKS } from "@/lib/credits/plans";
import { createSupabaseServiceClient } from "@/lib/db/service";
import { parseEnv } from "@/lib/env";
import { rateLimit } from "@/lib/security/rate-limit";
import { siteOrigin } from "@/lib/site-url";

export interface BillingState {
  message?: string;
}

const planSchema = z.enum(["growth", "advanced"]);
const packSchema = z.enum(CREDIT_PACKS.map((p) => p.id) as [string, ...string[]]);

/** Only the owner pays (spec §5: billing belongs to the account owner). */
async function ownerContext(slug: string) {
  const ctx = await requireOrg(slug);
  if (ctx.role !== "owner") return { error: "Only the account owner can manage billing." } as const;
  const svc = createSupabaseServiceClient();
  if (!svc) return { error: "Payments aren't available on this server." } as const;
  if (!ctx.user.email) return { error: "Add an email address to your account first." } as const;
  return {
    ...ctx,
    svc,
    email: ctx.user.email,
    isFounder: await isFounderAdmin(ctx.user, ctx.db),
  };
}

export async function upgrade(
  slug: string,
  _prev: BillingState,
  formData: FormData,
): Promise<BillingState> {
  const plan = planSchema.safeParse(formData.get("plan"));
  if (!plan.success) return { message: "Choose a plan." };
  const ctx = await ownerContext(slug);
  if ("error" in ctx) return { message: ctx.error };
  await track(
    { name: "upgrade_clicked", orgId: ctx.org.id, userId: ctx.user.id, props: { plan: plan.data } },
    ctx.svc,
  );
  if (!(await rateLimit("checkoutByUser", ctx.user.id, ctx.svc)))
    return { message: "Too many attempts. Wait a few minutes and try again." };
  const r = await startPlanCheckout(ctx.svc, {
    org: ctx.org,
    userId: ctx.user.id,
    email: ctx.email,
    plan: plan.data,
    origin: siteOrigin(await headers()),
    isFounder: ctx.isFounder,
  });
  if (!r.ok) return { message: r.message };
  redirect(r.url);
}

export async function buyPack(
  slug: string,
  _prev: BillingState,
  formData: FormData,
): Promise<BillingState> {
  const pack = packSchema.safeParse(formData.get("pack"));
  if (!pack.success) return { message: "Choose a credit pack." };
  const ctx = await ownerContext(slug);
  if ("error" in ctx) return { message: ctx.error };
  if (!(await rateLimit("checkoutByUser", ctx.user.id, ctx.svc)))
    return { message: "Too many attempts. Wait a few minutes and try again." };
  const r = await startPackCheckout(ctx.svc, {
    org: ctx.org,
    userId: ctx.user.id,
    email: ctx.email,
    packId: pack.data,
    origin: siteOrigin(await headers()),
    isFounder: ctx.isFounder,
  });
  if (!r.ok) return { message: r.message };
  redirect(r.url);
}

/** Stripe customer portal (UK) or Paystack's manage page (NG): update card, switch or cancel. */
export async function manageBilling(slug: string, _prev: BillingState): Promise<BillingState> {
  const ctx = await ownerContext(slug);
  if ("error" in ctx) return { message: ctx.error };
  const { data: sub } = await ctx.svc
    .from("subscriptions")
    .select("provider, provider_customer_id, provider_sub_id")
    .eq("org_id", ctx.org.id)
    .in("status", [...LIVE_SUB_STATUSES])
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!sub) return { message: "You don't have a paid plan to manage." };
  const env = parseEnv();
  const back = `${siteOrigin(await headers())}/${slug}/billing`;
  let url: string;
  try {
    if (sub.provider === "mock") url = `${back}/test-checkout?manage=1`;
    else if (sub.provider === "stripe" && sub.provider_customer_id)
      url = await createStripePortal(env, sub.provider_customer_id, back);
    else if (sub.provider === "paystack" && sub.provider_sub_id)
      url = await paystackManageLink(env, sub.provider_sub_id);
    else return { message: "Your plan is still being set up. Try again in a minute." };
  } catch (e) {
    console.error("[billing] manage link failed", e instanceof Error ? e.message : e);
    return { message: "We couldn't open billing management. Please try again shortly." };
  }
  redirect(url);
}

// ---------------------------------------------------------------- test checkout (BILLING_MOCK, local only)

const testSchema = z.object({ checkout: z.string().uuid(), outcome: z.enum(["pay", "decline"]) });

/**
 * Completes a fake checkout through the same code path as a real webhook.
 * Refused unless the mode is "mock", which needs BILLING_MOCK=1 and a local database.
 */
export async function completeTestCheckout(slug: string, formData: FormData) {
  const ctx = await ownerContext(slug);
  if ("error" in ctx) throw new Error(ctx.error);
  const env = parseEnv();
  if (billingMode(env, providerFor(ctx.org.market)) !== "mock" && packMode(env) !== "mock")
    throw new Error("Test payments are off");
  const input = testSchema.parse({
    checkout: formData.get("checkout"),
    outcome: formData.get("outcome"),
  });
  const { data: c } = await ctx.svc
    .from("billing_checkouts")
    .select("id, org_id, provider, kind, plan, amount_minor, currency, status")
    .eq("id", input.checkout)
    .eq("org_id", ctx.org.id)
    .eq("provider", "mock")
    .single();
  if (!c || c.status !== "pending") redirect(`/${slug}/billing`);
  if (input.outcome === "decline") {
    await ctx.svc
      .from("billing_checkouts")
      .update({ status: "failed", error: "Declined (test)" })
      .eq("id", c.id);
    redirect(`/${slug}/billing?cancelled=1`);
  }
  await processBillingEvent(ctx.svc, {
    provider: "mock",
    eventId: `mock_${c.id}`,
    type: "test.checkout",
    event:
      c.kind === "credit_pack"
        ? {
            kind: "pack_paid",
            checkoutId: c.id,
            providerRef: `mock_${c.id}`,
            amountMinor: c.amount_minor,
            currency: c.currency,
            country: ctx.org.market === "UK" ? "GB" : "NG",
          }
        : {
            kind: "subscription_active",
            checkoutId: c.id,
            orgId: ctx.org.id,
            customerId: `mock_cus_${ctx.org.id}`,
            subscriptionId: `mock_sub_${c.id}`,
            plan: c.plan as "growth" | "advanced",
            periodEnd: null,
            country: ctx.org.market === "UK" ? "GB" : "NG",
            customerEmail: ctx.email,
          },
  });
  redirect(`/${slug}/billing?checkout=${c.id}`);
}

/** Test stand-in for the provider's portal: cancel, or simulate a failed renewal. */
export async function testSubscriptionEvent(slug: string, formData: FormData) {
  const ctx = await ownerContext(slug);
  if ("error" in ctx) throw new Error(ctx.error);
  if (billingMode(parseEnv(), providerFor(ctx.org.market)) !== "mock")
    throw new Error("Test payments are off");
  const action = z.enum(["cancel", "fail"]).parse(formData.get("action"));
  const { data: sub } = await ctx.svc
    .from("subscriptions")
    .select("provider_sub_id")
    .eq("org_id", ctx.org.id)
    .eq("provider", "mock")
    .in("status", [...LIVE_SUB_STATUSES])
    .limit(1)
    .maybeSingle();
  if (!sub) redirect(`/${slug}/billing`);
  await processBillingEvent(ctx.svc, {
    provider: "mock",
    eventId: `mock_${action}_${sub.provider_sub_id}_${Date.now()}`,
    type: `test.${action}`,
    event:
      action === "cancel"
        ? { kind: "subscription_ended", subscriptionId: sub.provider_sub_id, customerId: null }
        : {
            kind: "payment_failed",
            subscriptionId: sub.provider_sub_id,
            customerId: null,
            invoiceUrl: null,
            nextAttempt: new Date(Date.now() + 3 * 86_400_000),
          },
  });
  redirect(`/${slug}/billing`);
}
