import { describe, expect, it } from "vitest";

import { friendlyError, magicLinkFeedback } from "@/lib/auth/errors";

describe("friendlyError", () => {
  it("maps Supabase auth error codes and messages", () => {
    expect(friendlyError("email_not_confirmed")).toMatch(/Confirm your email first/);
    expect(friendlyError("Email not confirmed")).toMatch(/Confirm your email first/);
    expect(friendlyError("invalid_credentials")).toMatch(/don't match/);
    expect(friendlyError("link_other_browser")).toMatch(/Your email is confirmed/);
    expect(friendlyError("link_expired")).toMatch(/expired or was already used/);
    expect(friendlyError("Email link is invalid or has expired")).toMatch(/expired/);
  });

  it("falls back to a generic message", () => {
    expect(friendlyError("something odd")).toBe("Something went wrong. Please try again.");
    expect(friendlyError(undefined)).toBe("Something went wrong. Please try again.");
  });
  it("explains Supabase's email sending limit instead of 'something went wrong'", () => {
    expect(friendlyError("over_email_send_rate_limit")).toMatch(/try again in an hour/);
    expect(friendlyError("email rate limit exceeded")).toMatch(/try again in an hour/);
    expect(friendlyError("over_request_rate_limit")).toMatch(/Too many attempts/);
  });
});

describe("magic-link delivery feedback", () => {
  it("does not confirm delivery or reveal sign-in account existence", () => {
    const success = magicLinkFeedback(false, null);
    expect(success.message).toMatch(/If the address matches an account and delivery succeeds/);
    expect(success.message).not.toMatch(/we.ve sent|email sent/i);
    for (const error of [
      { code: "user_not_found", message: "private@example.test" },
      { code: "over_email_send_rate_limit" },
      { code: "unexpected_failure" },
      { code: "transport_failure" },
    ]) {
      expect(magicLinkFeedback(false, error)).toEqual(success);
    }
  });
  it("does not claim invite-gated sign-up succeeded if delivery failed", () => {
    const failure = magicLinkFeedback(true, { code: "transport_failure" });
    expect(failure.ok).toBe(false);
    expect(failure.message).toMatch(/couldn.t request your email link/i);
    expect(magicLinkFeedback(true, { code: "over_email_send_rate_limit" }).message).toMatch(
      /try again in an hour/,
    );
    expect(magicLinkFeedback(true, null).message).toMatch(/request was accepted/);
  });
});
