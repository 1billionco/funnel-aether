/** Paths anyone may visit. Everything else needs a session (checked in proxy.ts). */
const PUBLIC_PREFIXES = [
  "/sign-in",
  "/sign-up",
  "/auth",
  "/f",
  "/u",
  "/r",
  "/api/public",
  "/api/webhooks",
  "/dev",
  "/pricing",
  "/privacy",
  "/terms",
  "/waitlist",
  // Link-preview images for the marketing pages (crawlers aren't signed in).
  "/opengraph-image",
  "/twitter-image",
];

export function isPublicPath(pathname: string): boolean {
  if (pathname === "/") return true;
  return PUBLIC_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}
