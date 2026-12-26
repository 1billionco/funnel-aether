import type { Config } from "@netlify/functions";

import { createSupabaseServiceClient } from "../../lib/db/service";
import { dispatchDueSends } from "../../lib/email/dispatch";
import { getEmailProvider } from "../../lib/email/provider";
import { BACKGROUND_SECRET_HEADER } from "../../lib/jobs/secret";
import { deliveryMode } from "../../lib/email/readiness";
import { functionEnv } from "../shared/env";

/**
 * Every 10 minutes (spec §3): finds due campaign emails and hands them to the
 * background function. Without background functions (JOB_RUNNER unset) it
 * sends a small batch itself, well inside the scheduled-function limit.
 */
export default async function dispatchCampaigns() {
  const env = functionEnv();
  if (deliveryMode(env, env.NEXT_PUBLIC_APP_ENV) !== "live") {
    console.warn(
      "Scheduled campaign delivery disabled: check environment and Resend configuration",
    );
    return;
  }
  if (env.JOB_RUNNER === "netlify" && env.NEXT_PUBLIC_SITE_URL && env.BACKGROUND_FN_SECRET) {
    const res = await fetch(
      `${env.NEXT_PUBLIC_SITE_URL.replace(/\/$/, "")}/.netlify/functions/dispatch-campaigns-background`,
      { method: "POST", headers: { [BACKGROUND_SECRET_HEADER]: env.BACKGROUND_FN_SECRET } },
    );
    if (res.status !== 202) console.error(`dispatch-campaigns: background returned ${res.status}`);
    return;
  }
  const db = createSupabaseServiceClient(env);
  if (!db || !env.NEXT_PUBLIC_SITE_URL) return;
  const r = await dispatchDueSends(db, {
    origin: env.NEXT_PUBLIC_SITE_URL,
    senderEnv: env,
    limit: 25,
    provider: getEmailProvider(env),
  });
  if (r.claimed) console.log(`dispatch-campaigns: sent ${r.sent}, failed ${r.failed}`);
}

export const config: Config = { schedule: "*/10 * * * *" };
