import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  otp: vi.fn(),
  rpc: vi.fn(),
  rate: vi.fn(),
}));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ set: vi.fn() }),
}));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/lib/db/server", () => ({
  createSupabaseServerClient: async () => ({
    auth: { signInWithOtp: mocks.otp },
    rpc: mocks.rpc,
  }),
}));
vi.mock("@/lib/db/service", () => ({ createSupabaseServiceClient: () => null }));
vi.mock("@/lib/auth/providers", () => ({ googleSignInEnabled: vi.fn() }));
vi.mock("@/lib/auth/post-sign-in", () => ({ afterSignIn: vi.fn() }));
vi.mock("@/lib/env", () => ({
  parseEnv: () => ({ NEXT_PUBLIC_SITE_URL: "https://example.test" }),
}));
vi.mock("@/lib/security/rate-limit", () => ({ rateLimit: mocks.rate }));

import { sendMagicLink } from "@/app/(auth)/actions";

function form(mode = "sign-in") {
  const data = new FormData();
  data.set("email", "reader@example.test");
  data.set("mode", mode);
  data.set("next", "/business/review");
  return data;
}

describe("email link server action", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.otp.mockResolvedValue({ error: null });
    mocks.rate.mockResolvedValue(true);
    mocks.rpc.mockResolvedValue({ data: "open" });
  });
  it("accepts one request without creating a user or asserting delivery", async () => {
    const result = await sendMagicLink({}, form());
    expect(result.ok).toBe(true);
    expect(result.message).toMatch(/If the address matches an account and delivery succeeds/);
    expect(mocks.otp).toHaveBeenCalledExactlyOnceWith({
      email: "reader@example.test",
      options: {
        shouldCreateUser: false,
        emailRedirectTo: "https://example.test/auth/callback?next=%2Fbusiness%2Freview",
      },
    });
  });
  it("gives indistinguishable sign-in feedback on unknown account and mailer failure", async () => {
    const accepted = await sendMagicLink({}, form());
    mocks.otp.mockResolvedValueOnce({ error: { code: "user_not_found", status: 400 } });
    expect(await sendMagicLink({}, form())).toEqual(accepted);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      mocks.otp.mockResolvedValueOnce({
        error: { code: "unexpected_failure", status: 503, message: "PRIVATE EMAIL LINK" },
      });
      expect(await sendMagicLink({}, form())).toEqual(accepted);
      expect(log).toHaveBeenCalledWith("[auth/magic-link]", "unexpected_failure", 503);
      expect(JSON.stringify(log.mock.calls)).not.toContain("PRIVATE EMAIL LINK");
      mocks.otp.mockRejectedValueOnce(new Error("PRIVATE EMAIL LINK"));
      expect(await sendMagicLink({}, form())).toEqual(accepted);
      expect(log).toHaveBeenCalledWith("[auth/magic-link]", "transport_failure");
    } finally {
      log.mockRestore();
    }
  });
  it("stops on rate limits before the provider and never claims a blocked request was sent", async () => {
    mocks.rate.mockResolvedValueOnce(false);
    const result = await sendMagicLink({}, form());
    expect(result.ok).not.toBe(true);
    expect(result.message).toMatch(/Too many attempts/);
    expect(mocks.otp).not.toHaveBeenCalled();
  });
  it("shows a safe retry on failed sign-up instead of claiming success", async () => {
    mocks.otp.mockResolvedValueOnce({ error: { code: "unexpected_failure", status: 503 } });
    const result = await sendMagicLink({}, form("sign-up"));
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/couldn.t request your email link/i);
  });
});
