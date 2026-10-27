import type { PlanId } from "../credits/plans";

export type ProviderName = "stripe" | "paystack" | "mock";
export type PaidPlan = Exclude<PlanId, "free">;
export type SubStatus = "active" | "past_due" | "non_renewing" | "cancelled" | "incomplete";

/**
 * Provider events normalised to what Funnel Aether acts on. Parsers only read
 * the provider payload; every decision (which org, which plan, how many
 * credits) is made in apply.ts against our own records.
 */
export type BillingEvent =
  | {
      kind: "subscription_active";
      /** Our billing_checkouts id, set when we created the checkout. */
      checkoutId: string | null;
      orgId: string | null;
      customerId: string | null;
      subscriptionId: string | null;
      plan: PaidPlan | null;
      periodEnd: Date | null;
      country: string | null;
      customerEmail: string | null;
    }
  | {
      kind: "subscription_renewed";
      subscriptionId: string | null;
      customerId: string | null;
      periodEnd: Date | null;
      /** Paystack: the plan the renewal charge was for, to tell one owner's businesses apart. */
      plan?: PaidPlan | null;
    }
  | {
      kind: "subscription_updated";
      subscriptionId: string;
      customerId: string | null;
      /** null when the event doesn't say (keep the current plan). */
      plan: PaidPlan | null;
      status: SubStatus;
      periodEnd: Date | null;
      cancelAt: Date | null;
      customerEmail?: string | null;
    }
  | {
      kind: "subscription_ended";
      subscriptionId: string | null;
      customerId: string | null;
      /** Our own row id, when we end a plan ourselves (grace period). */
      rowId?: string;
    }
  | {
      kind: "payment_failed";
      subscriptionId: string | null;
      customerId: string | null;
      invoiceUrl: string | null;
      nextAttempt: Date | null;
    }
  | {
      kind: "pack_paid";
      checkoutId: string;
      providerRef: string;
      amountMinor: number;
      currency: string;
      country: string | null;
    }
  | { kind: "ignored"; reason: string };

export interface VerifiedEvent {
  provider: ProviderName;
  /** Provider's event id (Stripe evt_…; Paystack has none, so we derive one). */
  eventId: string;
  type: string;
  event: BillingEvent;
}

export class WebhookSignatureError extends Error {
  constructor(message = "Invalid webhook signature") {
    super(message);
    this.name = "WebhookSignatureError";
  }
}
