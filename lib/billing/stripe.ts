import { createHmac, timingSafeEqual } from "node:crypto";

import type { Env } from "../env";

import type { BillingEvent, PaidPlan, SubStatus } from "./types";
import { WebhookSignatureError } from "./types";

/**
 * Stripe over REST, no SDK. Shapes checked against the official `stripe` npm
 * package 23.0.1 (API version 2026-09-30.endive), which we pin per request:
 * - the billing period lives on subscription items (`items.data[].current_period_end`),
 *   not the subscription;
 * - an invoice's subscription is `parent.subscription_details.subscription`.
 */
export const STRIPE_API_VERSION = "2026-09-30.endive";
const API = "https://api.stripe.com/v1";
/** Same tolerance as the official library. */
const TOLERANCE_SECONDS = 300;

/** Form-encodes nested params the way Stripe expects (a[b][0][c]=…). */
export function stripeForm(params: Record<string, unknown>, prefix = ""): string {
  const out: string[] = [];
  const add = (key: string, value: unknown) => {
    if (value === undefined || value === null) return;
    if (Array.isArray(value)) value.forEach((v, i) => add(`${key}[${i}]`, v));
    else if (typeof value === "object") {
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) add(`${key}[${k}]`, v);
    } else out.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`);
  };
  for (const [k, v] of Object.entries(params)) add(prefix ? `${prefix}[${k}]` : k, v);
  return out.join("&");
}

async function stripePost<T>(
  key: string,
  path: string,
  params: Record<string, unknown>,
  idempotencyKey: string,
): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${key}`,
      "content-type": "application/x-www-form-urlencoded",
      "stripe-version": STRIPE_API_VERSION,
      "idempotency-key": idempotencyKey,
    },
    body: stripeForm(params),
    signal: AbortSignal.timeout(15_000),
  });
  const body = (await res.json().catch(() => ({}))) as T & { error?: { message?: string } };
  if (!res.ok)
    throw new Error(`Stripe ${path} failed (${res.status}): ${body.error?.message ?? ""}`);
  return body;
}

export async function createStripeCheckout(
  env: Env,
  input: {
    checkoutId: string;
    orgId: string;
    plan: PaidPlan;
    customerId: string | null;
    customerEmail: string;
    successUrl: string;
    cancelUrl: string;
  },
): Promise<{ url: string; sessionId: string }> {
  const price = stripePriceFor(env, input.plan);
  if (!env.STRIPE_SECRET_KEY || !price) throw new Error("Stripe isn't configured");
  const metadata = { org_id: input.orgId, checkout_id: input.checkoutId, plan: input.plan };
  const session = await stripePost<{ id: string; url: string }>(
    env.STRIPE_SECRET_KEY,
    "/checkout/sessions",
    {
      mode: "subscription",
      line_items: [{ price, quantity: 1 }],
      // Cards confirm at checkout. Delayed methods (e.g. Bacs) would need async handling first.
      payment_method_types: ["card"],
      client_reference_id: input.checkoutId,
      ...(input.customerId
        ? { customer: input.customerId }
        : { customer_email: input.customerEmail }),
      // Country for the market check (spec §5): flag a mismatch, never block.
      billing_address_collection: "required",
      metadata,
      subscription_data: { metadata },
      success_url: input.successUrl,
      cancel_url: input.cancelUrl,
      locale: "en-GB",
    },
    `checkout-${input.checkoutId}`,
  );
  return { url: session.url, sessionId: session.id };
}

export async function createStripePortal(
  env: Env,
  customerId: string,
  returnUrl: string,
): Promise<string> {
  if (!env.STRIPE_SECRET_KEY) throw new Error("Stripe isn't configured");
  const s = await stripePost<{ url: string }>(
    env.STRIPE_SECRET_KEY,
    "/billing_portal/sessions",
    { customer: customerId, return_url: returnUrl },
    `portal-${customerId}-${Math.floor(Date.now() / 60_000)}`,
  );
  return s.url;
}

export function stripePriceFor(env: Env, plan: PaidPlan) {
  return plan === "growth" ? env.STRIPE_PRICE_GROWTH_GBP : env.STRIPE_PRICE_ADVANCED_GBP;
}

function planForPrice(env: Env, priceId: string | undefined | null): PaidPlan | null {
  if (!priceId) return null;
  if (priceId === env.STRIPE_PRICE_GROWTH_GBP) return "growth";
  if (priceId === env.STRIPE_PRICE_ADVANCED_GBP) return "advanced";
  return null;
}

// ---------------------------------------------------------------- webhooks

/** Header `Stripe-Signature: t=…,v1=…[,v1=…]`; HMAC-SHA256 of `${t}.${body}` with the whsec_ secret. */
export function verifyStripeSignature(
  rawBody: string,
  header: string | null,
  secret: string | undefined,
  now = Date.now(),
): void {
  if (!secret) throw new WebhookSignatureError("Stripe webhook secret not set");
  if (!header || !rawBody) throw new WebhookSignatureError();
  let t = -1;
  const sigs: string[] = [];
  for (const part of header.split(",")) {
    const [k, v] = part.split("=", 2);
    if (k === "t") t = Number(v);
    else if (k === "v1" && v) sigs.push(v);
  }
  if (!Number.isFinite(t) || t < 0 || !sigs.length) throw new WebhookSignatureError();
  const expected = Buffer.from(
    createHmac("sha256", secret).update(`${t}.${rawBody}`, "utf8").digest("hex"),
  );
  const ok = sigs.some((s) => {
    const given = Buffer.from(s);
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
  if (!ok) throw new WebhookSignatureError();
  if (Math.floor(now / 1000) - t > TOLERANCE_SECONDS)
    throw new WebhookSignatureError("Stripe webhook timestamp too old");
}

/** Test helper / documentation of the format. */
export function signStripePayload(
  rawBody: string,
  secret: string,
  t = Math.floor(Date.now() / 1000),
) {
  const sig = createHmac("sha256", secret).update(`${t}.${rawBody}`, "utf8").digest("hex");
  return `t=${t},v1=${sig}`;
}

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" ? (v as Obj) : {});
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const idOf = (v: unknown): string | null => str(v) ?? str(obj(v).id);
const date = (v: unknown): Date | null =>
  typeof v === "number" && Number.isFinite(v) ? new Date(v * 1000) : null;

function mapStatus(s: string | null, cancelAtPeriodEnd: boolean): SubStatus {
  switch (s) {
    case "active":
    case "trialing":
      return cancelAtPeriodEnd ? "non_renewing" : "active";
    case "past_due":
    case "unpaid":
      return "past_due";
    case "canceled":
    case "incomplete_expired":
      return "cancelled";
    default:
      return "incomplete";
  }
}

function invoiceSubscription(invoice: Obj): string | null {
  return idOf(obj(obj(invoice.parent).subscription_details).subscription);
}

/** Reads a verified Stripe event into what we act on. Unknown types are ignored. */
export function normaliseStripeEvent(env: Env, payload: Obj): BillingEvent {
  const o = obj(obj(payload.data).object);
  switch (payload.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded": {
      if (o.mode !== "subscription")
        return { kind: "ignored", reason: "not a subscription checkout" };
      if (o.payment_status !== "paid" && o.payment_status !== "no_payment_required")
        return { kind: "ignored", reason: `payment_status ${String(o.payment_status)}` };
      const meta = obj(o.metadata);
      const plan = str(meta.plan);
      return {
        kind: "subscription_active",
        checkoutId: str(o.client_reference_id) ?? str(meta.checkout_id),
        orgId: str(meta.org_id),
        customerId: idOf(o.customer),
        subscriptionId: idOf(o.subscription),
        plan: plan === "growth" || plan === "advanced" ? plan : null,
        periodEnd: null,
        country: str(obj(obj(o.customer_details).address).country),
        customerEmail: str(obj(o.customer_details).email) ?? str(o.customer_email),
      };
    }
    // customer.subscription.created is deliberately ignored: activation comes from
    // checkout.session.completed, and a late "incomplete" created event must not undo it.
    case "customer.subscription.updated": {
      const item = obj((obj(o.items).data as unknown[] | undefined)?.[0]);
      return {
        kind: "subscription_updated",
        subscriptionId: idOf(o) ?? "",
        customerId: idOf(o.customer),
        plan: planForPrice(env, idOf(item.price)),
        status: mapStatus(str(o.status), o.cancel_at_period_end === true),
        periodEnd: date(item.current_period_end),
        cancelAt: date(o.cancel_at),
      };
    }
    case "customer.subscription.deleted":
      return { kind: "subscription_ended", subscriptionId: idOf(o), customerId: idOf(o.customer) };
    case "invoice.paid": {
      if (o.billing_reason !== "subscription_cycle")
        return { kind: "ignored", reason: `invoice ${String(o.billing_reason)}` };
      const line = obj((obj(o.lines).data as unknown[] | undefined)?.[0]);
      return {
        kind: "subscription_renewed",
        subscriptionId: invoiceSubscription(o),
        customerId: idOf(o.customer),
        periodEnd: date(obj(line.period).end),
      };
    }
    case "invoice.payment_failed":
      return {
        kind: "payment_failed",
        subscriptionId: invoiceSubscription(o),
        customerId: idOf(o.customer),
        invoiceUrl: str(o.hosted_invoice_url),
        nextAttempt: date(o.next_payment_attempt),
      };
    default:
      return { kind: "ignored", reason: `unhandled ${String(payload.type)}` };
  }
}
