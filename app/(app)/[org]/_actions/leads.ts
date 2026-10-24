"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { track } from "@/lib/analytics/events";
import { canEdit, requireOrg } from "@/lib/auth/session";
import { getPrimaryBrand } from "@/lib/brands";
import { createSupabaseServiceClient } from "@/lib/db/service";
import { withOrg } from "@/lib/db/with-org";
import { dispatchJob } from "@/lib/jobs/dispatch";
import { captureLead, rescoreLead } from "@/lib/leads/capture";
import { formSlug, isAllowedAccent } from "@/lib/leads/forms";
import { IMPORTS_BUCKET } from "@/lib/leads/import";
import {
  FIELD_KEYS,
  fieldModeSchema,
  formSettingsSchema,
  leadStatusSchema,
  manualLeadSchema,
} from "@/lib/leads/validation";

export interface LeadActionState {
  ok?: boolean;
  message?: string;
  errors?: Record<string, string>;
  id?: string;
}

const uuid = z.string().uuid();

/** Owners and editors manage leads and forms; reviewers can look but not change. */
async function editor(slug: string) {
  const ctx = await requireOrg(slug);
  if (!canEdit(ctx.role)) throw new Error("Only owners and editors can change leads and forms.");
  const svc = createSupabaseServiceClient();
  if (!svc) throw new Error("Leads need SUPABASE_SERVICE_ROLE_KEY on the server.");
  return { ...ctx, svc, scoped: withOrg(svc, ctx.org.id) };
}

function fail(e: unknown): LeadActionState {
  return {
    ok: false,
    message: e instanceof Error ? e.message : "Something went wrong. Please try again.",
  };
}

function issues(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const i of error.issues) out[String(i.path[0] ?? "form")] ??= i.message;
  return out;
}

const LIMIT_MESSAGE =
  "You've reached your plan's contact limit. Remove old leads or upgrade to add more.";

// ---------------------------------------------------------------- leads

export async function addLead(
  slug: string,
  _prev: LeadActionState,
  formData: FormData,
): Promise<LeadActionState> {
  try {
    const parsed = manualLeadSchema.safeParse(Object.fromEntries(formData));
    if (!parsed.success) return { ok: false, errors: issues(parsed.error) };
    const { svc, org, user, scoped } = await editor(slug);
    const result = await captureLead(svc, {
      org,
      source: "manual",
      name: parsed.data.name,
      email: parsed.data.email,
      phone: parsed.data.phone,
      company: parsed.data.company,
      actorId: user.id,
    });
    if (!result.ok)
      return {
        ok: false,
        message: result.reason === "contact_limit" ? LIMIT_MESSAGE : "We couldn't add that lead.",
      };
    if (parsed.data.notes) {
      await scoped
        .update("leads", { notes: parsed.data.notes })
        .eq("id", result.leadId)
        .is("notes", null);
    }
    revalidatePath(`/${slug}`, "layout");
    return {
      ok: true,
      id: result.leadId,
      message: result.created
        ? "Lead added."
        : "They were already in your leads, so we updated them.",
    };
  } catch (e) {
    return fail(e);
  }
}

export async function setLeadStatus(
  slug: string,
  id: string,
  status: string,
): Promise<LeadActionState> {
  try {
    const s = leadStatusSchema.safeParse(status);
    if (!s.success || !uuid.safeParse(id).success) return { ok: false, message: "Pick a status." };
    const { scoped, user } = await editor(slug);
    const { data: lead } = await scoped.select("leads", "status").eq("id", id).maybeSingle();
    if (!lead) return { ok: false, message: "Lead not found." };
    if (lead.status === s.data) return { ok: true };
    await scoped.update("leads", { status: s.data }).eq("id", id);
    await scoped.insert("lead_events", {
      lead_id: id,
      type: "status_change",
      payload: { from: lead.status, to: s.data },
      actor: user.id,
    });
    revalidatePath(`/${slug}/leads`, "layout");
    return { ok: true, message: "Status updated." };
  } catch (e) {
    return fail(e);
  }
}

const noteSchema = z.string().trim().min(1, "Write a note first.").max(2000);

export async function addLeadNote(
  slug: string,
  id: string,
  _prev: LeadActionState,
  formData: FormData,
): Promise<LeadActionState> {
  try {
    const note = noteSchema.safeParse(formData.get("note"));
    if (!note.success) return { ok: false, errors: { note: note.error.issues[0]!.message } };
    if (!uuid.safeParse(id).success) return { ok: false, message: "Lead not found." };
    const { scoped, user } = await editor(slug);
    const { data: lead } = await scoped.select("leads", "id").eq("id", id).maybeSingle();
    if (!lead) return { ok: false, message: "Lead not found." };
    await scoped.insert("lead_events", {
      lead_id: id,
      type: "note",
      payload: { text: note.data },
      actor: user.id,
    });
    revalidatePath(`/${slug}/leads/${id}`);
    return { ok: true, message: "Note added." };
  } catch (e) {
    return fail(e);
  }
}

/** Erasure (UK GDPR / NDPA): the lead and their timeline are deleted, not hidden. */
export async function deleteLead(slug: string, id: string): Promise<LeadActionState> {
  try {
    if (!uuid.safeParse(id).success) return { ok: false, message: "Lead not found." };
    const { scoped, user, org, svc } = await editor(slug);
    const { error } = await scoped.delete("leads").eq("id", id);
    if (error) return { ok: false, message: "We couldn't delete that lead." };
    await svc.from("admin_audit").insert({
      actor: user.id,
      action: "lead_deleted",
      payload: { org_id: org.id, lead_id: id },
    });
  } catch (e) {
    return fail(e);
  }
  revalidatePath(`/${slug}`, "layout");
  redirect(`/${slug}/leads`);
}

// ---------------------------------------------------------------- import / export

const importStartSchema = z.object({
  filename: z.string().trim().min(1).max(200),
  size: z
    .number()
    .int()
    .positive()
    .max(5 * 1024 * 1024, "CSV files can be up to 5 MB."),
});

/** Step 1: a signed URL so the browser uploads the CSV straight to private storage. */
export async function requestImportUpload(
  slug: string,
  input: z.input<typeof importStartSchema>,
): Promise<LeadActionState & { path?: string; token?: string }> {
  try {
    const parsed = importStartSchema.safeParse(input);
    if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message };
    if (!/\.(csv|txt)$/i.test(parsed.data.filename))
      return { ok: false, message: "Upload a .csv file." };
    const { svc, org } = await editor(slug);
    const path = `${org.id}/${randomUUID()}.csv`;
    const { data, error } = await svc.storage.from(IMPORTS_BUCKET).createSignedUploadUrl(path);
    if (error || !data)
      return { ok: false, message: "We couldn't start the upload. Please try again." };
    return { ok: true, path, token: data.token };
  } catch (e) {
    return fail(e);
  }
}

const importSchema = z.object({
  path: z.string().max(200),
  consentConfirmed: z.boolean(),
});

/** Step 2: queue the import as a background job. */
export async function startImport(
  slug: string,
  input: z.input<typeof importSchema>,
): Promise<LeadActionState> {
  try {
    const parsed = importSchema.safeParse(input);
    if (!parsed.success) return { ok: false, message: "Upload the file again." };
    const { svc, org, user } = await editor(slug);
    if (!parsed.data.path.startsWith(`${org.id}/`))
      return { ok: false, message: "Upload the file again." };
    const consentText = parsed.data.consentConfirmed
      ? `Imported from a list by ${user.email ?? "a team member"} on ${new Date().toISOString().slice(0, 10)}. They confirmed everyone on it agreed to receive marketing emails from ${org.name}.`
      : null;
    const jobId = await dispatchJob(
      {
        orgId: org.id,
        type: "import_leads",
        payload: {
          path: parsed.data.path,
          actorId: user.id,
          emailConsent: parsed.data.consentConfirmed,
          consentText,
        },
      },
      svc,
    );
    return { ok: true, id: jobId, message: "Importing. This usually takes a few seconds." };
  } catch (e) {
    return fail(e);
  }
}

/** Polled by the import dialog. */
export async function getImportStatus(slug: string, jobId: string) {
  if (!uuid.safeParse(jobId).success) return null;
  const { db, org } = await requireOrg(slug);
  const { data } = await db
    .from("jobs")
    .select("status, result, error")
    .eq("org_id", org.id)
    .eq("id", jobId)
    .maybeSingle();
  return data;
}

// ---------------------------------------------------------------- forms

function readFormSettings(formData: FormData) {
  const fields = Object.fromEntries(
    FIELD_KEYS.map((k) => [k, fieldModeSchema.catch("off").parse(formData.get(`field_${k}`))]),
  );
  return formSettingsSchema.safeParse({
    title: formData.get("title"),
    intro: formData.get("intro") || undefined,
    fields,
    consentText: formData.get("consentText"),
    whatsappOptInText: formData.get("whatsappOptInText") || undefined,
    thankYou: formData.get("thankYou") || undefined,
    whatsappNumber: formData.get("whatsappNumber") || undefined,
    accent: formData.get("accent"),
    isActive: formData.get("isActive") === "on",
  });
}

export async function saveForm(
  slug: string,
  formId: string | null,
  _prev: LeadActionState,
  formData: FormData,
): Promise<LeadActionState> {
  let savedId: string | null = formId;
  try {
    const parsed = readFormSettings(formData);
    if (!parsed.success) return { ok: false, errors: issues(parsed.error) };
    if (!isAllowedAccent(parsed.data.accent))
      return { ok: false, errors: { accent: "Pick a colour." } };
    const { scoped, org, user, db, svc } = await editor(slug);
    const values = {
      title: parsed.data.title,
      intro: parsed.data.intro ?? null,
      fields: parsed.data.fields,
      consent_text: parsed.data.consentText,
      whatsapp_opt_in_text: parsed.data.whatsappOptInText ?? null,
      thank_you: parsed.data.thankYou ?? null,
      whatsapp_number: parsed.data.whatsappNumber ?? null,
      accent: parsed.data.accent,
      is_active: parsed.data.isActive,
    };
    if (formId) {
      if (!uuid.safeParse(formId).success) return { ok: false, message: "Form not found." };
      const { data, error } = await scoped
        .update("forms", values)
        .eq("id", formId)
        .is("deleted_at", null)
        .select("id");
      if (error || !data?.length) return { ok: false, message: "We couldn't save that form." };
      revalidatePath(`/${slug}/leads`, "layout");
      return { ok: true, id: formId, message: "Saved. Changes are live on your form now." };
    }
    const brand = await getPrimaryBrand(db, org.id);
    if (!brand) return { ok: false, message: "Set up your brand first." };
    let attempt = 0;
    for (;;) {
      const id = randomUUID();
      const { error } = await scoped.insert("forms", {
        id,
        brand_id: brand.id,
        slug: formSlug(org.name),
        created_by: user.id,
        ...values,
      });
      if (!error) {
        savedId = id;
        break;
      }
      if (error.code !== "23505" || ++attempt > 4)
        return { ok: false, message: "We couldn't create that form." };
    }
    await track({ name: "form_created", orgId: org.id, userId: user.id }, svc);
  } catch (e) {
    return fail(e);
  }
  revalidatePath(`/${slug}/leads`, "layout");
  redirect(`/${slug}/leads/forms/${savedId}?created=1`);
}

export async function deleteForm(slug: string, formId: string): Promise<LeadActionState> {
  try {
    if (!uuid.safeParse(formId).success) return { ok: false, message: "Form not found." };
    const { scoped } = await editor(slug);
    // Soft delete keeps the link from leads to the form they came through.
    await scoped
      .update("forms", { deleted_at: new Date().toISOString(), is_active: false })
      .eq("id", formId);
  } catch (e) {
    return fail(e);
  }
  revalidatePath(`/${slug}/leads`, "layout");
  redirect(`/${slug}/leads?tab=forms`);
}

/** Recompute a lead's score on demand (e.g. after editing details). */
export async function refreshLeadScore(slug: string, id: string) {
  const { svc, org } = await editor(slug);
  if (!uuid.safeParse(id).success) return null;
  return rescoreLead(svc, org.id, id);
}
