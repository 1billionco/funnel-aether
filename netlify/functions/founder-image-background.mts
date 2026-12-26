import type { Context } from "@netlify/functions";
import { z } from "zod";
import { createSupabaseServiceClient } from "../../lib/db/service";
import { parseEnv } from "../../lib/env";
import { BACKGROUND_SECRET_HEADER, verifySharedSecret } from "../../lib/jobs/secret";
import { runHostedImage, hostedImageConfigured } from "../../lib/publishing/hosted-image";
import { founderPreviewEnv } from "../shared/founder-preview-env";
export default async function founderImageBackground(req: Request, context: Context) {
  const env = founderPreviewEnv(context.deploy.context);
  if (
    context.deploy.context !== "production" ||
    req.method !== "POST" ||
    !verifySharedSecret(req.headers.get(BACKGROUND_SECRET_HEADER), env.BACKGROUND_FN_SECRET) ||
    !hostedImageConfigured(env)
  )
    return;
  const parsed = z
    .object({ jobId: z.string().uuid() })
    .strict()
    .safeParse(await req.json().catch(() => null));
  if (!parsed.success) return;
  const db = createSupabaseServiceClient(parseEnv(env));
  if (!db) return;
  await runHostedImage(db, parsed.data.jobId, env);
}
