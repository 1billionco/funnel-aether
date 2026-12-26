/** Maps database/auth error codes to plain-English messages (§7.5). */
const MESSAGES: Record<string, string> = {
  signups_closed:
    "We're not taking new sign-ups right now. Join the waitlist and we'll be in touch.",
  invite_required: "You need an invite code to join the beta.",
  invite_invalid: "That invite code isn't valid or has been used up.",
  invite_wrong_market: "That invite code is for a different country.",
  already_owns_org: "You already have a business set up. Open it from the menu.",
  beta_full: "The beta is full for now. Join the waitlist and we'll be in touch.",
  market_locked: "Your country is locked after your first payment.",
  invalid_name: "Enter your business name.",
  rate_limited: "Too many attempts. Wait a few minutes and try again.",
  invalid_credentials: "That email and password don't match. Try again or use an email link.",
  not_configured: "Sign-in isn't set up on this server yet (no database connected).",
  email_not_confirmed:
    "Confirm your email first: open the link we sent you. If it has expired, sign up again with the same email to get a new one.",
  link_other_browser:
    "Your email is confirmed. That link opened in a different browser from the one you signed up in, so sign in here to continue.",
  link_expired: "That link has expired or was already used. Request a new one.",
  google_unavailable: "Google sign-in isn't available yet. Please use your email instead.",
  google_cancelled: "Google sign-in was cancelled. Try again, or use your email instead.",
  // Supabase Auth limits how many emails it sends per hour (low on its built-in mailer).
  over_email_send_rate_limit:
    "We've sent a lot of sign-in emails in the last hour, so we can't send yours just now. Please try again in an hour.",
  over_request_rate_limit: "Too many attempts. Wait a few minutes and try again.",
};

export function friendlyError(codeOrMessage: string | undefined | null): string {
  if (!codeOrMessage) return "Something went wrong. Please try again.";
  for (const [code, message] of Object.entries(MESSAGES)) {
    if (codeOrMessage.includes(code)) return message;
  }
  if (/invalid login credentials/i.test(codeOrMessage)) return MESSAGES.invalid_credentials!;
  if (/email not confirmed/i.test(codeOrMessage)) return MESSAGES.email_not_confirmed!;
  if (/otp_expired|invalid or has expired|code verifier/i.test(codeOrMessage))
    return MESSAGES.link_expired!;
  if (/email rate limit/i.test(codeOrMessage)) return MESSAGES.over_email_send_rate_limit!;
  if (/already registered/i.test(codeOrMessage))
    return "You already have an account. Sign in instead.";
  return "Something went wrong. Please try again.";
}

/**
 * Email-link requests are not delivery receipts. Sign-in must give the same
 * public result for registered and unknown accounts, even on provider errors,
 * so users cannot probe account existence. Operational failures are logged
 * by the caller. Invite-gated sign-up can show a specific safe failure.
 */
export function magicLinkFeedback(
  isSignUp: boolean,
  error: { code?: string; message?: string } | null,
): { ok: boolean; message: string } {
  if (isSignUp && error) {
    const reason = error.code ?? error.message;
    const mapped = friendlyError(reason);
    return {
      ok: false,
      message:
        mapped === friendlyError(undefined)
          ? "We couldn't request your email link right now. Wait a few minutes and try again."
          : mapped,
    };
  }
  return {
    ok: true,
    message: isSignUp
      ? "Your email-link request was accepted. Check your inbox or spam folder and open the link in this browser. If it doesn't arrive, wait a few minutes and request another."
      : "If the address matches an account and delivery succeeds, a sign-in link should arrive shortly. Check your inbox and spam folder, and open it in this browser. If it doesn't arrive, wait before requesting another link, or use your password. Repeated requests may need an hour to reset.",
  };
}
