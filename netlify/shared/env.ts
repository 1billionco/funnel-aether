import { parseEnv } from "../../lib/env";

/** Standalone Netlify functions read env with Netlify.env.get() (spec §3). */
export function functionEnv() {
  const keys = [
    "NEXT_PUBLIC_SUPABASE_URL",
    "SUPABASE_SERVICE_ROLE_KEY",
    "NEXT_PUBLIC_SITE_URL",
    "RESEND_API_KEY",
    "RESEND_WEBHOOK_SECRET",
    "EMAIL_FROM_DOMAIN",
    "BACKGROUND_FN_SECRET",
    "JOB_RUNNER",
  ] as const;
  return parseEnv({
    ...Object.fromEntries(keys.map((k) => [k, Netlify.env.get(k)])),
    NEXT_PUBLIC_APP_ENV: Netlify.env.get("CONTEXT"),
  });
}
