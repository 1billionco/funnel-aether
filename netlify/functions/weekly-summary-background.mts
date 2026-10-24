import { writeAllWeeklySummaries } from "../../lib/analytics/weekly-job";
import { createSupabaseServiceClient } from "../../lib/db/service";
import { BACKGROUND_SECRET_HEADER, verifySharedSecret } from "../../lib/jobs/secret";
import { functionEnv } from "../shared/env";

/** Writes every active business's weekly summary (up to 15 minutes). Shared-secret protected. */
export default async function weeklySummaryBackground(req: Request) {
  const env = functionEnv();
  if (!verifySharedSecret(req.headers.get(BACKGROUND_SECRET_HEADER), env.BACKGROUND_FN_SECRET)) {
    console.warn("weekly-summary-background: rejected (bad or missing secret)");
    return;
  }
  const db = createSupabaseServiceClient(env);
  if (!db) return;
  console.log(`weekly-summary-background: wrote ${await writeAllWeeklySummaries(db)} summaries`);
}
