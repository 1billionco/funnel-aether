/**
 * Safe internal redirect target (blocks open redirects). Browsers strip tabs and
 * newlines and treat "\" like "/", so "/\t/evil.com" or "/\evil.com" would
 * leave the site; anything that doesn't resolve to our own origin is refused.
 */
export function safeNextPath(next: string | null | undefined, fallback = "/"): string {
  if (!next || !next.startsWith("/") || /[\u0000-\u001f\u007f\\]/.test(next)) return fallback;
  try {
    const base = "https://app.invalid";
    const url = new URL(next, base);
    if (url.origin !== base) return fallback;
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return fallback;
  }
}
