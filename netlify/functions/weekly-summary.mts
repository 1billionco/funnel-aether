import type { Config } from "@netlify/functions";

import { writeAllWeeklySummaries, isMondaySixLondon } from "../../lib/analytics/weekly-job";
import { createSupabaseServiceClient } from "../../lib/db/service";
import { BACKGROUND_SECRET_HEADER } from "../../lib/jobs/secret";
import { functionEnv } from "../shared/env";

/**
 * Mondays 06:00 Europe/London (spec §3). Schedules are UTC, so this runs at
 * 05:00 and 06:00 UTC and only proceeds in the run that is 06:00 in London.
 * Hands the work to a background function when one is available.
 */
export default async function weeklySummary() {
  if (!isMondaySixLondon()) return;
  const env = functionEnv();
  if (env.JOB_RUNNER === "netlify" && env.NEXT_PUBLIC_SITE_URL && env.BACKGROUND_FN_SECRET) {
    const res = await fetch(
      `${env.NEXT_PUBLIC_SITE_URL.replace(/\/$/, "")}/.netlify/functions/weekly-summary-background`,
      { method: "POST", headers: { [BACKGROUND_SECRET_HEADER]: env.BACKGROUND_FN_SECRET } },
    );
    if (res.status !== 202) console.error(`weekly-summary: background returned ${res.status}`);
    return;
  }
  const db = createSupabaseServiceClient(env);
  if (!db) return;
  console.log(
    `weekly-summary: wrote ${await writeAllWeeklySummaries(db, new Date(), 150)} summaries`,
  );
}

export const config: Config = { schedule: "0 5,6 * * 1" };
