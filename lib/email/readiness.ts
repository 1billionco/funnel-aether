import { parseEnv, type Env } from "../env";

export const deliveryUnavailable =
  "Email delivery isn’t set up for this site yet. You can save and edit this campaign, but sending is unavailable.";

/** Only a local stack may simulate activation. Never infer an email link from request headers. */
export function deliveryMode(env: Env = parseEnv(), context = process.env.NEXT_PUBLIC_APP_ENV) {
  const url = env.NEXT_PUBLIC_SITE_URL;
  if (!url) return "off";
  if (context === "local" || context === "development" || context === "dev") {
    const loopback = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/;
    return loopback.test(url) && loopback.test(env.NEXT_PUBLIC_SUPABASE_URL ?? "") ? "test" : "off";
  }
  if (
    context !== "production" ||
    !env.RESEND_API_KEY ||
    !env.RESEND_WEBHOOK_SECRET ||
    !env.EMAIL_FROM_DOMAIN
  )
    return "off";
  if (!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(env.EMAIL_FROM_DOMAIN))
    return "off";
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "https:" && parsed.origin === url.replace(/\/$/, "")) return "live";
  } catch {
    return "off";
  }
  return "off";
}
