import { requestOrigin } from "./auth/origin";
import { parseEnv } from "./env";

/** Public origin for links we hand out (forms, unsubscribe): the configured site URL, else the request's. */
export function siteOrigin(h: Headers) {
  const env = parseEnv();
  return env.NEXT_PUBLIC_SITE_URL ? env.NEXT_PUBLIC_SITE_URL.replace(/\/$/, "") : requestOrigin(h);
}
