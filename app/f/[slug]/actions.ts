"use server";

import { headers } from "next/headers";

import type { Market, PlanId } from "@/lib/credits/plans";
import { createSupabaseServiceClient } from "@/lib/db/service";
import { captureLead } from "@/lib/leads/capture";
import { readFields, submissionSchema, pickUtm } from "@/lib/leads/validation";
import { rateLimit } from "@/lib/security/rate-limit";
import { clientIp, hashIp } from "@/lib/security/request";

export interface PublicFormState {
  done?: boolean;
  full?: boolean;
  message?: string;
  errors?: Record<string, string>;
  values?: Record<string, string>;
}

/**
 * Public submission (spec §7.4 #11). Works without JavaScript (progressive
 * enhancement). Honeypot + per-IP rate limit; consent is stored with the exact
 * sentence shown and a timestamp, and only when the box was ticked.
 */
export async function submitPublicForm(
  slug: string,
  utmInput: Record<string, string>,
  _prev: PublicFormState,
  formData: FormData,
): Promise<PublicFormState> {
  const values = Object.fromEntries(
    ["name", "email", "phone", "company", "message"].map((k) => [k, String(formData.get(k) ?? "")]),
  );
  // Bots fill every field, including this hidden one. Pretend it worked.
  if (String(formData.get("website") ?? "").trim()) return { done: true };

  const svc = createSupabaseServiceClient();
  if (!svc) return { message: "This form isn't available right now.", values };
  const ipHash = hashIp(clientIp(await headers()));
  if (!(await rateLimit("formSubmitByIp", ipHash, svc)))
    return { message: "Too many attempts. Please wait a minute and try again.", values };

  const { data: form } = await svc
    .from("forms")
    .select(
      "id, org_id, fields, consent_text, is_active, deleted_at, organizations!inner(plan, market, deleted_at)",
    )
    .eq("slug", slug)
    .maybeSingle();
  // A deleted business (within its 30-day grace) takes no new leads, even from a cached page.
  if (
    !form ||
    !form.is_active ||
    form.deleted_at ||
    (form.organizations as unknown as { deleted_at: string | null }).deleted_at
  )
    return { message: "This form is closed.", values };

  const parsed = submissionSchema(readFields(form.fields)).safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    const errors: Record<string, string> = {};
    for (const i of parsed.error.issues) errors[String(i.path[0])] ??= i.message;
    return { errors, values };
  }
  const d = parsed.data;
  const org = form.organizations as unknown as { plan: PlanId; market: Market };
  const result = await captureLead(svc, {
    org: { id: form.org_id, plan: org.plan, market: org.market },
    source: "form",
    formId: form.id,
    name: d.name,
    email: d.email,
    phone: d.phone,
    company: d.company,
    message: d.message,
    // WhatsApp opt-in only means something when we have their number.
    whatsappOptIn: d.whatsappOptIn && !!d.phone,
    emailConsent: d.emailConsent && !!d.email,
    consentText: form.consent_text,
    ipHash,
    utm: pickUtm(utmInput),
  });
  if (!result.ok) {
    if (result.reason === "contact_limit") return { full: true };
    return { message: "Something went wrong. Please try again.", values };
  }
  return { done: true };
}
