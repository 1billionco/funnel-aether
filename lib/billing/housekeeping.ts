import type { ServiceSupabase } from "../db/service";
import { parseEnv, type Env } from "../env";

import { processBillingEvent } from "./apply";
import type { ProviderName } from "./types";

/** Days a failed payment may stay unpaid before the plan ends (D-064). */
export const PAST_DUE_GRACE_DAYS = 14;

/**
 * Daily safety net. Providers normally cancel after their own retries, but if
 * one never does (Paystack can leave a subscription "attention" indefinitely),
 * a past-due plan ends after the grace period instead of staying paid for
 * free. It runs through the same event path, so it's recorded and the owner is
 * told; a later successful payment reactivates the plan as a normal renewal.
 */
export async function endExpiredGracePeriods(
  db: ServiceSupabase,
  now = new Date(),
  max = 50,
  env: Env = parseEnv(),
) {
  const cutoff = new Date(now.getTime() - PAST_DUE_GRACE_DAYS * 86_400_000).toISOString();
  const { data: overdue } = await db
    .from("subscriptions")
    .select("id, provider, provider_sub_id, provider_customer_id")
    .eq("status", "past_due")
    .lt("last_payment_failed_at", cutoff)
    .limit(max);
  let ended = 0;
  for (const s of overdue ?? []) {
    const r = await processBillingEvent(
      db,
      {
        provider: s.provider as ProviderName,
        eventId: `grace_${s.id}_${now.toISOString().slice(0, 10)}`,
        type: "grace.expired",
        event: {
          kind: "subscription_ended",
          subscriptionId: s.provider_sub_id,
          customerId: s.provider_customer_id,
          // End exactly this row, even if its provider ids are missing or shared.
          rowId: s.id,
        },
      },
      env,
    );
    if (r.status === "processed" && !r.note) ended++;
  }
  return ended;
}

export { endExpiredBetaPlans } from "./beta";
