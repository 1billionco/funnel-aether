import type { Config } from "@netlify/functions";

import { endExpiredGracePeriods } from "../../lib/billing/housekeeping";
import { createSupabaseServiceClient } from "../../lib/db/service";
import { BACKGROUND_SECRET_HEADER } from "../../lib/jobs/secret";
import { functionEnv } from "../shared/env";

/**
 * Daily: finds plans whose payment has failed for longer than the grace period
 * (D-064) and hands the work to the background function (spec §3: scheduled
 * functions only find work).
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
  console.log(
    `billing-housekeeping: ended ${await endExpiredGracePeriods(db, new Date(), 10, env)} plans`,
  );
}

export const config: Config = { schedule: "17 4 * * *" };
