import { NextResponse, type NextRequest } from "next/server";
import type { EmailOtpType } from "@supabase/supabase-js";

import { safeNextPath } from "@/lib/auth/safe-next";
import { createSupabaseServerClient } from "@/lib/db/server";
import { requestOrigin } from "@/lib/auth/origin";
import { afterSignIn } from "@/lib/auth/post-sign-in";

/**
 * Lands magic links (PKCE code or token_hash) and Google OAuth. After the
 * session exists, founder admins listed in FOUNDER_ADMIN_EMAILS get the
 * profile flag (so DB-side checks such as invite exemption see it).
 */
export async function GET(request: NextRequest) {
  const url = request.nextUrl;
  const requestedNext = url.searchParams.get("next");
  const origin = requestOrigin(request.headers);
  const fail = (reason: string, detail?: string) => {
    // Shows in the Netlify function log; the visitor only sees a mapped message.
    console.error("[auth/callback]", reason, detail ?? "");
    return NextResponse.redirect(new URL(`/sign-in?error=${encodeURIComponent(reason)}`, origin));
  };

  const db = await createSupabaseServerClient();
  if (!db) return fail("not_configured");

  const code = url.searchParams.get("code");
  const tokenHash = url.searchParams.get("token_hash");
  const type = url.searchParams.get("type") as EmailOtpType | null;

  if (code) {
    const { error } = await db.auth.exchangeCodeForSession(code);
    if (error) {
      // Opened in a different browser from the one that asked for the link. Supabase has
      // still confirmed the email, so the visitor only needs to sign in here.
      if (error.code === "pkce_code_verifier_not_found") return fail("link_other_browser");
      return fail("link_expired", `exchange: ${error.message}`);
    }
  } else if (tokenHash && type) {
    const { error } = await db.auth.verifyOtp({ token_hash: tokenHash, type });
    if (error) return fail("link_expired", `verify: ${error.message}`);
  } else if (
    url.searchParams.get("error") === "access_denied" &&
    !url.searchParams.get("error_code")?.startsWith("otp")
  ) {
    // The visitor pressed Cancel on Google's consent screen.
    return fail("google_cancelled", url.searchParams.get("error_description") ?? "");
  } else {
    // Supabase reports link errors as error_code (e.g. otp_expired) plus a description.
    return fail(
      "link_expired",
      `${url.searchParams.get("error_code") ?? "no_code"}: ${url.searchParams.get("error_description") ?? ""}`,
    );
  }

  const { data } = await db.auth.getUser();
  if (!data.user) return fail("link_expired");
  const home = await afterSignIn(db, data.user);
  const next = safeNextPath(requestedNext, home);

  return NextResponse.redirect(new URL(next, origin));
}
