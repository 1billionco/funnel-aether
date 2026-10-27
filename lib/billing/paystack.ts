import { createHash, createHmac, timingSafeEqual } from "node:crypto";

import type { Env } from "../env";

import type { BillingEvent, PaidPlan } from "./types";
import { WebhookSignatureError } from "./types";

/**
 * Paystack over REST, no SDK. Endpoints and fields checked against Paystack's
 * official OpenAPI spec (PaystackHQ/openapi, dist/paystack.yaml); webhook
 * signing and sample events against their official dev CLI
 * (@paystack-oss/dev-cli): `x-paystack-signature` = hex HMAC-SHA512 of the raw
 * body with the secret key. Amounts are in kobo.
 */
const API = "https://api.paystack.co";

async function paystackPost<T>(key: string, path: string, body: unknown): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify(body ?? {}),
    signal: AbortSignal.timeout(15_000),
  });
  const json = (await res.json().catch(() => ({}))) as {
    status?: boolean;
    message?: string;
    data?: T;
  };
  if (!res.ok || !json.status || !json.data)
    throw new Error(`Paystack ${path} failed (${res.status}): ${json.message ?? ""}`);
  return json.data;
}

export function paystackPlanFor(env: Env, plan: PaidPlan) {
  return plan === "growth" ? env.PAYSTACK_PLAN_GROWTH_NGN : env.PAYSTACK_PLAN_ADVANCED_NGN;
}

function planForCode(env: Env, code: string | null): PaidPlan | null {
  if (!code) return null;
  if (code === env.PAYSTACK_PLAN_GROWTH_NGN) return "growth";
  if (code === env.PAYSTACK_PLAN_ADVANCED_NGN) return "advanced";
  return null;
}

/**
 * Starts a Paystack checkout. For a subscription pass `planCode` (Paystack then
 * uses the plan's amount); for a credit pack pass the amount in kobo.
 */
export async function initializePaystack(
  env: Env,
  input: {
    checkoutId: string;
    orgId: string;
    email: string;
    amountKobo: number;
    planCode?: string;
    kind: "subscription" | "credit_pack";
    callbackUrl: string;
  },
): Promise<{ url: string; reference: string }> {
  if (!env.PAYSTACK_SECRET_KEY) throw new Error("Paystack isn't configured");
  const data = await paystackPost<{ authorization_url: string; reference: string }>(
    env.PAYSTACK_SECRET_KEY,
    "/transaction/initialize",
    {
      email: input.email,
      amount: input.amountKobo,
      currency: "NGN",
      reference: input.checkoutId,
      callback_url: input.callbackUrl,
      ...(input.planCode ? { plan: input.planCode } : {}),
      metadata: JSON.stringify({
        org_id: input.orgId,
        checkout_id: input.checkoutId,
        kind: input.kind,
      }),
    },
  );
  return { url: data.authorization_url, reference: data.reference };
}

/** A Paystack-hosted page where the customer updates their card or cancels. */
export async function paystackManageLink(env: Env, subscriptionCode: string): Promise<string> {
  if (!env.PAYSTACK_SECRET_KEY) throw new Error("Paystack isn't configured");
  const data = await paystackPost<{ link: string }>(
    env.PAYSTACK_SECRET_KEY,
    `/subscription/${encodeURIComponent(subscriptionCode)}/manage/link`,
    {},
  );
  return data.link;
}

// ---------------------------------------------------------------- webhooks

export function verifyPaystackSignature(
  rawBody: string,
  header: string | null,
  secretKey: string | undefined,
): void {
  if (!secretKey) throw new WebhookSignatureError("Paystack secret key not set");
  if (!header || !rawBody) throw new WebhookSignatureError();
  const expected = Buffer.from(createHmac("sha512", secretKey).update(rawBody).digest("hex"));
  const given = Buffer.from(header.trim().toLowerCase());
  if (given.length !== expected.length || !timingSafeEqual(given, expected))
    throw new WebhookSignatureError();
}

/** Test helper / documentation of the format. */
export function signPaystackPayload(rawBody: string, secretKey: string) {
  return createHmac("sha512", secretKey).update(rawBody).digest("hex");
}

/**
 * Paystack events carry no event id, and retries resend the same body, so a
 * hash of the body is a stable idempotency key.
 */
export function paystackEventId(rawBody: string) {
  return `ps_${createHash("sha256").update(rawBody).digest("hex").slice(0, 40)}`;
}

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" ? (v as Obj) : {});
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const date = (v: unknown): Date | null => {
  const d = typeof v === "string" ? new Date(v) : null;
  return d && !Number.isNaN(d.getTime()) ? d : null;
};

/** Our metadata comes back as an object (or a JSON string; or 0/"" when absent). */
function metadataOf(v: unknown): Obj {
  if (typeof v === "string") {
    try {
      return obj(JSON.parse(v));
    } catch {
      return {};
    }
  }
  return obj(v);
}

export function normalisePaystackEvent(env: Env, payload: Obj): BillingEvent {
  const d = obj(payload.data);
  const customer = obj(d.customer);
  const customerId = str(customer.customer_code);
  switch (payload.event) {
    case "charge.success": {
      if (d.status !== "success") return { kind: "ignored", reason: "charge not successful" };
      const meta = metadataOf(d.metadata);
      const country = str(obj(d.authorization).country_code)?.toUpperCase() ?? null;
      if (meta.kind === "credit_pack") {
        if (!Number.isSafeInteger(Number(d.amount)))
          return { kind: "ignored", reason: "credit pack charge without an amount" };
        return {
          kind: "pack_paid",
          checkoutId: str(meta.checkout_id) ?? str(d.reference) ?? "",
          providerRef: str(d.reference) ?? "",
          amountMinor: Number(d.amount),
          currency: str(d.currency) ?? "",
          country,
        };
      }
      const planCode = str(obj(d.plan).plan_code);
      if (!planCode) return { kind: "ignored", reason: "charge without plan or pack" };
      // First payment carries our metadata; renewals are charged by Paystack without it.
      if (str(meta.checkout_id)) {
        return {
          kind: "subscription_active",
          checkoutId: str(meta.checkout_id),
          orgId: str(meta.org_id),
          customerId,
          subscriptionId: null,
          plan: planForCode(env, planCode),
          periodEnd: null,
          country,
          customerEmail: str(customer.email),
        };
      }
      return {
        kind: "subscription_renewed",
        subscriptionId: null,
        customerId,
        periodEnd: null,
        plan: planForCode(env, planCode),
      };
    }
    case "subscription.create":
      return {
        kind: "subscription_updated",
        subscriptionId: str(d.subscription_code) ?? "",
        customerId,
        plan: planForCode(env, str(obj(d.plan).plan_code)),
        status: "active",
        periodEnd: date(d.next_payment_date),
        cancelAt: null,
        customerEmail: str(customer.email),
      };
    case "subscription.not_renew":
      return {
        kind: "subscription_updated",
        subscriptionId: str(d.subscription_code) ?? "",
        customerId,
        plan: null,
        status: "non_renewing",
        periodEnd: date(d.next_payment_date),
        cancelAt: date(d.next_payment_date),
      };
    case "subscription.disable":
      return { kind: "subscription_ended", subscriptionId: str(d.subscription_code), customerId };
    case "invoice.payment_failed": {
      const sub = obj(d.subscription);
      return {
        kind: "payment_failed",
        subscriptionId: str(sub.subscription_code) ?? str(d.subscription_code),
        customerId,
        invoiceUrl: null,
        nextAttempt: date(sub.next_payment_date),
      };
    }
    default:
      return { kind: "ignored", reason: `unhandled ${String(payload.event)}` };
  }
}
