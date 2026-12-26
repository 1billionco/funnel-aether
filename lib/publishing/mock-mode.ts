/** Mock publishing is off unless explicitly enabled against a disposable local DB.
 * This is a safety gate, not a future production publishing feature flag.
 */
export function mockPublishingEnabled(
  env: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  if (
    env.AETHER_MOCK_PUBLISHING !== "1" ||
    env.NODE_ENV === "production" ||
    env.NETLIFY ||
    env.CONTEXT ||
    env.NEXT_PUBLIC_APP_ENV === "production" ||
    !env.SUPABASE_SERVICE_ROLE_KEY ||
    !env.NEXT_PUBLIC_SUPABASE_URL
  )
    return false;
  try {
    const url = new URL(env.NEXT_PUBLIC_SUPABASE_URL);
    return (
      url.protocol === "http:" &&
      (url.hostname === "127.0.0.1" || url.hostname === "localhost") &&
      url.port === "54321" &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      url.pathname === "/"
    );
  } catch {
    return false;
  }
}
