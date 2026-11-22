import "server-only";

import { parseEnv } from "@/lib/env";

/**
 * Whether Google sign-in is switched on in Supabase (Authentication →
 * Sign In / Providers). Asked of Supabase's public auth settings endpoint, so
 * the button only appears when it will work: with the provider off, Supabase
 * answers the Google redirect with a raw JSON error instead of a sign-in page.
 * Cached for 5 minutes; any failure means "off".
 */
export async function googleSignInEnabled(): Promise<boolean> {
  const env = parseEnv();
  if (!env.NEXT_PUBLIC_SUPABASE_URL || !env.NEXT_PUBLIC_SUPABASE_ANON_KEY) return false;
  try {
    const res = await fetch(`${env.NEXT_PUBLIC_SUPABASE_URL.replace(/\/$/, "")}/auth/v1/settings`, {
      headers: { apikey: env.NEXT_PUBLIC_SUPABASE_ANON_KEY },
      next: { revalidate: 300 },
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return false;
    return parseGoogleEnabled(await res.json());
  } catch {
    return false;
  }
}

/** `{ external: { google: true } }` from GoTrue's /settings. */
export function parseGoogleEnabled(settings: unknown): boolean {
  const external = (settings as { external?: Record<string, unknown> } | null)?.external;
  return external?.google === true;
}
