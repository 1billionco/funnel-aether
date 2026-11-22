import { describe, expect, it } from "vitest";

import { parseGoogleEnabled } from "@/lib/auth/providers";

describe("Google sign-in availability", () => {
  // Shape of Supabase Auth's GET /auth/v1/settings (checked against the local stack).
  it("is on only when Supabase says the Google provider is enabled", () => {
    expect(parseGoogleEnabled({ external: { google: true, email: true } })).toBe(true);
    expect(parseGoogleEnabled({ external: { google: false, email: true } })).toBe(false);
    expect(parseGoogleEnabled({})).toBe(false);
    expect(parseGoogleEnabled(null)).toBe(false);
    expect(parseGoogleEnabled({ external: { google: "true" } })).toBe(false);
  });
});
