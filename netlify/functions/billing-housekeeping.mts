import type { Config } from "@netlify/functions";

import { endExpiredBetaPlans, endExpiredGracePeriods } from "../../lib/billing/housekeeping";
import { createSupabaseServiceClient } from "../../lib/db/service";
import { BACKGROUND_SECRET_HEADER } from "../../lib/jobs/secret";
import { functionEnv } from "../shared/env";

/**
 * Daily: ends plans unpaid past the grace period (D-064) and free beta plans
 * past their end date (D-074), handing the work to the background function
 * (spec §3: scheduled functions only find work).
 */
export default async function billingHousekeeping() {
  const env = functionEnv();
  if (env.JOB_RUNNER === "netlify" && env.NEXT_PUBLIC_SITE_URL && env.BACKGROUND_FN_SECRET) {
    const res = await fetch(
      `${env.NEXT_PUBLIC_SITE_URL.replace(/\/$/, "")}/.netlify/functions/billing-housekeeping-background`,
      { method: "POST", headers: { [BACKGROUND_SECRET_HEADER]: env.BACKGROUND_FN_SECRET } },
    );
    if (res.status !== 202)
      console.error(`billing-housekeeping: background returned ${res.status}`);
    return;
  }
  const db = createSupabaseServiceClient(env);
  if (!db) return;
  const ended = await endExpiredGracePeriods(db, new Date(), 10, env);
  const betas = await endExpiredBetaPlans(db, new Date(), 10, env);
  console.log(`billing-housekeeping: ended ${ended} unpaid plans, ${betas} beta plans`);
}

export const config: Config = { schedule: "17 4 * * *" };
