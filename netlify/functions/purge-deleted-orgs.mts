import type { Config } from "@netlify/functions";

import { createSupabaseServiceClient } from "../../lib/db/service";
import { BACKGROUND_SECRET_HEADER } from "../../lib/jobs/secret";
import { purgeDeletedOrgs } from "../../lib/privacy/purge";
import { functionEnv } from "../shared/env";

/** Daily: hands erasure of businesses deleted 30+ days ago to the background function. */
export default async function purgeDeleted() {
  const env = functionEnv();
  if (env.JOB_RUNNER === "netlify" && env.NEXT_PUBLIC_SITE_URL && env.BACKGROUND_FN_SECRET) {
    const res = await fetch(
      `${env.NEXT_PUBLIC_SITE_URL.replace(/\/$/, "")}/.netlify/functions/purge-deleted-orgs-background`,
      { method: "POST", headers: { [BACKGROUND_SECRET_HEADER]: env.BACKGROUND_FN_SECRET } },
    );
    if (res.status !== 202) console.error(`purge-deleted-orgs: background returned ${res.status}`);
    return;
  }
  const db = createSupabaseServiceClient(env);
  if (!db) return;
  console.log(`purge-deleted-orgs: erased ${await purgeDeletedOrgs(db, new Date(), 5)} businesses`);
}

export const config: Config = { schedule: "43 3 * * *" };
