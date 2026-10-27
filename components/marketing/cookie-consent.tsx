"use client";

import * as React from "react";
import Link from "next/link";

import { Button } from "@/components/ui/button";

export const CONSENT_COOKIE = "fa_consent";
const OPEN_EVENT = "fa:cookie-settings";

function setConsent(value: "granted" | "denied") {
  // A year; essential cookies (sign-in, theme, Lite mode) don't need consent.
  document.cookie = `${CONSENT_COOKIE}=${value}; Path=/; Max-Age=31536000; SameSite=Lax${location.protocol === "https:" ? "; Secure" : ""}`;
}

/**
 * Loads PostHog only after consent (spec §9, PECR). Mirrors the official
 * snippet's mechanics: a stub holding the init call, then the library from
 * PostHog's assets host picks it up.
 */
function loadPosthog(key: string, host: string) {
  const w = window as unknown as { posthog?: unknown };
  if (w.posthog) return;
  const stub = [] as unknown[] & { _i?: unknown[]; __SV?: number };
  stub._i = [[key, { api_host: host, person_profiles: "identified_only" }, "posthog"]];
  stub.__SV = 1;
  w.posthog = stub;
  const s = document.createElement("script");
  s.async = true;
  s.crossOrigin = "anonymous";
  s.src = `${host.replace(".i.posthog.com", "-assets.i.posthog.com")}/static/array.js`;
  document.head.appendChild(s);
}

export function CookieConsent({
  initial,
  posthogKey,
  posthogHost,
}: {
  initial: "granted" | "denied" | null;
  posthogKey: string;
  posthogHost: string;
}) {
  const [open, setOpen] = React.useState(initial === null);

  React.useEffect(() => {
    if (initial === "granted") loadPosthog(posthogKey, posthogHost);
    const reopen = () => setOpen(true);
    window.addEventListener(OPEN_EVENT, reopen);
    return () => window.removeEventListener(OPEN_EVENT, reopen);
  }, [initial, posthogKey, posthogHost]);

  if (!open) return <span data-cookie-consent hidden />;
  const decide = (value: "granted" | "denied") => {
    setConsent(value);
    setOpen(false);
    if (value === "granted") loadPosthog(posthogKey, posthogHost);
    // Withdrawing consent: reload so the analytics script is gone from this page too.
    else if ((window as unknown as { posthog?: unknown }).posthog) location.reload();
  };
  return (
    <section
      data-cookie-consent
      aria-label="Cookie choices"
      className="fixed inset-x-3 bottom-3 z-50 mx-auto flex max-w-2xl flex-col gap-3 rounded-card border border-line bg-surface p-4 text-sm shadow-soft sm:flex-row sm:items-center lg:bottom-6"
    >
      <p className="flex-1">
        We&apos;d like to use analytics cookies (PostHog, EU) to see how the product is used. They
        only load if you say yes.{" "}
        <Link href="/privacy#cookies" className="underline">
          More
        </Link>
      </p>
      <div className="flex gap-2">
        <Button variant="outline" size="sm" onClick={() => decide("denied")}>
          No thanks
        </Button>
        <Button size="sm" onClick={() => decide("granted")}>
          Accept analytics
        </Button>
      </div>
    </section>
  );
}

/** Footer link: reopens the banner, or explains cookies when analytics isn't on. */
export function CookieSettingsLink() {
  return (
    <Link
      href="/privacy#cookies"
      className="hover:text-ink"
      onClick={(e) => {
        if (document.querySelector("[data-cookie-consent]")) {
          e.preventDefault();
          window.dispatchEvent(new Event(OPEN_EVENT));
        }
      }}
    >
      Cookies
    </Link>
  );
}
