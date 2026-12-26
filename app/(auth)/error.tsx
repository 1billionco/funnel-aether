"use client";

import { Button } from "@/components/ui/button";

/** A fresh navigation is required after a deployment mismatch. Never replay an
 * email request, password submission or other auth action automatically. */
export default function AuthError() {
  return (
    <section
      role="alert"
      className="flex flex-col gap-4 rounded-card border border-line bg-surface p-6"
    >
      <h1 className="font-display text-xl">Let&apos;s refresh your sign-in page</h1>
      <p className="text-sm text-muted">
        The page may have been updated, or the connection may have been interrupted. Refresh to load
        the latest version, then try again. No sign-in request will be repeated automatically. If
        you already received an email link, you can still check your inbox.
      </p>
      <Button type="button" onClick={() => window.location.reload()}>
        Refresh and try again
      </Button>
    </section>
  );
}
