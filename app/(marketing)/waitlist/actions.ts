"use server";

import { headers } from "next/headers";

import { track } from "@/lib/analytics/events";
import { createSupabaseServiceClient } from "@/lib/db/service";
import { rateLimit } from "@/lib/security/rate-limit";
import { clientIp, hashIp } from "@/lib/security/request";
import { WAITLIST_CONSENT, waitlistSchema } from "@/lib/waitlist";

export interface WaitlistState {
  done?: boolean;
  message?: string;
  errors?: Record<string, string>;
  values?: Record<string, string>;
}

/** Works without JavaScript. Honeypot + per-IP rate limit; never reveals who's already on the list. */
export async function joinWaitlist(
  _prev: WaitlistState,
  formData: FormData,
): Promise<WaitlistState> {
  const values = {
    email: String(formData.get("email") ?? ""),
    businessName: String(formData.get("businessName") ?? ""),
    market: String(formData.get("market") ?? ""),
  };
  if (String(formData.get("website") ?? "").trim()) return { done: true };
  const parsed = waitlistSchema.safeParse({
    email: values.email,
    market: values.market,
    businessName: values.businessName || undefined,
    consent: formData.get("consent") ?? undefined,
  });
  if (!parsed.success) {
    const errors: Record<string, string> = {};
    for (const i of parsed.error.issues) errors[String(i.path[0])] ??= i.message;
    return { errors, values };
  }
  const svc = createSupabaseServiceClient();
  if (!svc) return { message: "The waitlist isn't available right now.", values };
  const ipHash = hashIp(clientIp(await headers()));
  if (!(await rateLimit("formSubmitByIp", ipHash, svc)))
    return { message: "Too many attempts. Please wait a minute and try again.", values };

  const { error } = await svc.from("waitlist").insert({
    email: parsed.data.email,
    market: parsed.data.market,
    business_name: parsed.data.businessName ?? null,
    consent_text: WAITLIST_CONSENT,
    ip_hash: ipHash,
  });
  // 23505: already on the list. Same answer either way, so the form can't be used to look people up.
  if (error && error.code !== "23505")
    return { message: "Something went wrong. Please try again.", values };
  if (!error) await track({ name: "waitlist_joined", props: { market: parsed.data.market } }, svc);
  return { done: true };
}
