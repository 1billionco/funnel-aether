import { createSupabaseServiceClient } from "../../lib/db/service";
import { dispatchDueSends } from "../../lib/email/dispatch";
import { getEmailProvider } from "../../lib/email/provider";
import { BACKGROUND_SECRET_HEADER, verifySharedSecret } from "../../lib/jobs/secret";
import { deliveryMode } from "../../lib/email/readiness";
import { functionEnv } from "../shared/env";

/** Sends due campaign emails in batches (up to 15 minutes). Shared-secret protected. */
export default async function dispatchCampaignsBackground(req: Request) {
  const env = functionEnv();
  if (deliveryMode(env, env.NEXT_PUBLIC_APP_ENV) !== "live") {
    console.warn(
      "Scheduled campaign delivery disabled: check environment and Resend configuration",
    );
    return;
  }
  if (!verifySharedSecret(req.headers.get(BACKGROUND_SECRET_HEADER), env.BACKGROUND_FN_SECRET)) {
    console.warn("dispatch-campaigns-background: rejected (bad or missing secret)");
    return;
  }
  const db = createSupabaseServiceClient(env);
  if (!db || !env.NEXT_PUBLIC_SITE_URL) return;
  const provider = getEmailProvider(env);
  // Several batches; the SQL claim enforces every cap, so stopping early is safe.
  for (let i = 0; i < 10; i++) {
    const r = await dispatchDueSends(db, {
      origin: env.NEXT_PUBLIC_SITE_URL,
      senderEnv: env,
      limit: 100,
      provider,
    });
    if (r.claimed) console.log(`dispatch-campaigns-background: sent ${r.sent}, failed ${r.failed}`);
    if (r.claimed < 100) break;
  }
}
