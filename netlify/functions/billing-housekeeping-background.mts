import { endExpiredBetaPlans, endExpiredGracePeriods } from "../../lib/billing/housekeeping";
import { createSupabaseServiceClient } from "../../lib/db/service";
import { BACKGROUND_SECRET_HEADER, verifySharedSecret } from "../../lib/jobs/secret";
import { functionEnv } from "../shared/env";

/** Ends plans past their payment grace period (up to 15 minutes). Shared-secret protected. */
export default async function billingHousekeepingBackground(req: Request) {
  const env = functionEnv();
  if (!verifySharedSecret(req.headers.get(BACKGROUND_SECRET_HEADER), env.BACKGROUND_FN_SECRET)) {
    console.warn("billing-housekeeping-background: rejected (bad or missing secret)");
    return;
  }
  const db = createSupabaseServiceClient(env);
  if (!db) return;
  const ended = await endExpiredGracePeriods(db, new Date(), 200, env);
  const betas = await endExpiredBetaPlans(db, new Date(), 200, env);
  console.log(`billing-housekeeping-background: ended ${ended} unpaid plans, ${betas} beta plans`);
}
