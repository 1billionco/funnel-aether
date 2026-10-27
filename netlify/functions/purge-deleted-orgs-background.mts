import { createSupabaseServiceClient } from "../../lib/db/service";
import { BACKGROUND_SECRET_HEADER, verifySharedSecret } from "../../lib/jobs/secret";
import { purgeDeletedOrgs } from "../../lib/privacy/purge";
import { functionEnv } from "../shared/env";

/** Erases businesses past their 30-day grace period (up to 15 minutes). Shared-secret protected. */
export default async function purgeDeletedBackground(req: Request) {
  const env = functionEnv();
  if (!verifySharedSecret(req.headers.get(BACKGROUND_SECRET_HEADER), env.BACKGROUND_FN_SECRET)) {
    console.warn("purge-deleted-orgs-background: rejected (bad or missing secret)");
    return;
  }
  const db = createSupabaseServiceClient(env);
  if (!db) return;
  console.log(`purge-deleted-orgs-background: erased ${await purgeDeletedOrgs(db)} businesses`);
}
