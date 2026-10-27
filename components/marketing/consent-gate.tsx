import { cookies } from "next/headers";

import { parseEnv } from "@/lib/env";

import { CONSENT_COOKIE, CookieConsent } from "./cookie-consent";

/**
 * Renders the consent banner only when product analytics is configured: with
 * no PostHog key there are no non-essential cookies to ask about. Read on the
 * server, so a returning visitor's choice never flashes the banner.
 */
export async function ConsentGate() {
  const env = parseEnv();
  if (!env.NEXT_PUBLIC_POSTHOG_KEY) return null;
  const value = (await cookies()).get(CONSENT_COOKIE)?.value;
  return (
    <CookieConsent
      initial={value === "granted" || value === "denied" ? value : null}
      posthogKey={env.NEXT_PUBLIC_POSTHOG_KEY}
      posthogHost={env.NEXT_PUBLIC_POSTHOG_HOST ?? "https://eu.i.posthog.com"}
    />
  );
}
