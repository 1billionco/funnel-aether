"use server";

import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { requireFounderAdmin } from "@/lib/auth/session";
import { CREDIT_PACKS } from "@/lib/credits/plans";
import { createSupabaseServiceClient } from "@/lib/db/service";

export interface AdminState {
  ok?: boolean;
  message?: string;
}

async function adminDb() {
  const { user } = await requireFounderAdmin();
  const db = createSupabaseServiceClient();
  if (!db) throw new Error("SUPABASE_SERVICE_ROLE_KEY is required for admin actions");
  return { db, user };
}

const settingsSchema = z.object({
  signupMode: z.enum(["open", "invite", "closed"]),
  maxOrgs: z.coerce.number().int().min(0).max(100_000),
});

export async function saveSignupSettings(
  _prev: AdminState,
  formData: FormData,
): Promise<AdminState> {
  const { db, user } = await adminDb();
  const parsed = settingsSchema.safeParse({
    signupMode: formData.get("signupMode"),
    maxOrgs: formData.get("maxOrgs"),
  });
  if (!parsed.success) return { message: "Check the values and try again." };
  const { error } = await db
    .from("app_settings")
    .update({
      signup_mode: parsed.data.signupMode,
      max_orgs: parsed.data.maxOrgs,
      updated_by: user.id,
      updated_at: new Date().toISOString(),
    })
    .eq("id", true);
  if (error) return { message: error.message };
  await db
    .from("admin_audit")
    .insert({ actor: user.id, action: "signup_settings", payload: parsed.data });
  revalidatePath("/admin");
  return { ok: true, message: "Saved." };
}

const inviteSchema = z.object({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9-]{4,40}$/)
    .optional()
    .or(z.literal("").transform(() => undefined)),
  maxUses: z.coerce.number().int().min(1).max(10_000),
  market: z.enum(["UK", "NG", "ANY"]),
  expiresInDays: z.coerce.number().int().min(0).max(365),
  note: z.string().trim().max(200).optional(),
  // Free beta access (D-074): a paid plan at no charge until a date.
  grantsPlan: z.enum(["none", "growth", "advanced"]).default("none"),
  grantUntil: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .or(z.literal("").transform(() => undefined)),
});

export async function createInvite(_prev: AdminState, formData: FormData): Promise<AdminState> {
  const { db, user } = await adminDb();
  const parsed = inviteSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success)
    return { message: "Codes use letters, numbers and dashes (4–40 characters)." };
  const code = parsed.data.code ?? `BETA-${randomBytes(4).toString("hex").toUpperCase()}`;
  const grant = parsed.data.grantsPlan === "none" ? null : parsed.data.grantsPlan;
  // The free plan runs to the end of the chosen day (UK time is close enough for a beta).
  const grantUntil = parsed.data.grantUntil
    ? new Date(`${parsed.data.grantUntil}T23:59:59Z`)
    : null;
  if (grant && (!grantUntil || grantUntil.getTime() <= Date.now()))
    return { message: "Choose a future end date for the free plan." };
  const { error } = await db.from("beta_invites").insert({
    code,
    max_uses: parsed.data.maxUses,
    market: parsed.data.market === "ANY" ? null : parsed.data.market,
    expires_at: parsed.data.expiresInDays
      ? new Date(Date.now() + parsed.data.expiresInDays * 86_400_000).toISOString()
      : null,
    note: parsed.data.note || null,
    created_by: user.id,
    grants_plan: grant,
    grant_until: grant ? grantUntil!.toISOString() : null,
  });
  if (error)
    return { message: error.code === "23505" ? "That code already exists." : error.message };
  await db
    .from("admin_audit")
    .insert({ actor: user.id, action: "invite_created", payload: { code, grants_plan: grant } });
  revalidatePath("/admin");
  return { ok: true, message: `Created ${code}.` };
}

const aiSchema = z.object({
  killSwitch: z.enum(["on", "off"]),
  budget: z.coerce.number().min(0).max(10_000),
});

/** Kill switch + global daily AI budget (spec §6.6). */
export async function saveAiControls(_prev: AdminState, formData: FormData): Promise<AdminState> {
  const { db, user } = await adminDb();
  const parsed = aiSchema.safeParse({
    killSwitch: formData.get("killSwitch") ?? "off",
    budget: formData.get("budget"),
  });
  if (!parsed.success) return { message: "Check the budget and try again." };
  const { error } = await db
    .from("app_settings")
    .update({
      ai_kill_switch: parsed.data.killSwitch === "on",
      ai_daily_budget_usd: parsed.data.budget,
      updated_by: user.id,
      updated_at: new Date().toISOString(),
    })
    .eq("id", true);
  if (error) return { message: error.message };
  await db
    .from("admin_audit")
    .insert({ actor: user.id, action: "ai_controls", payload: parsed.data });
  revalidatePath("/admin");
  return {
    ok: true,
    message: parsed.data.killSwitch === "on" ? "AI generation is paused for everyone." : "Saved.",
  };
}

const emailSchema = z.object({
  paused: z.enum(["on", "off"]),
  dailyCap: z.coerce.number().int().min(0).max(1_000_000),
  monthlyCap: z.coerce.number().int().min(0).max(10_000_000),
});

/** Global email caps (kept below the provider's plan limits) and a pause for all sending. */
export async function saveEmailControls(
  _prev: AdminState,
  formData: FormData,
): Promise<AdminState> {
  const { db, user } = await adminDb();
  const parsed = emailSchema.safeParse({
    paused: formData.get("paused") ?? "off",
    dailyCap: formData.get("dailyCap"),
    monthlyCap: formData.get("monthlyCap"),
  });
  if (!parsed.success) return { message: "Check the caps and try again." };
  const { error } = await db
    .from("app_settings")
    .update({
      email_sending_paused: parsed.data.paused === "on",
      email_daily_cap: parsed.data.dailyCap,
      email_monthly_cap: parsed.data.monthlyCap,
      updated_by: user.id,
      updated_at: new Date().toISOString(),
    })
    .eq("id", true);
  if (error) return { message: error.message };
  await db
    .from("admin_audit")
    .insert({ actor: user.id, action: "email_controls", payload: parsed.data });
  revalidatePath("/admin");
  return {
    ok: true,
    message: parsed.data.paused === "on" ? "All email sending is paused." : "Saved.",
  };
}

/** Lets a business send again after an automatic pause (bounces or a complaint). */
export async function resumeOrgEmail(orgId: string): Promise<AdminState> {
  const { db, user } = await adminDb();
  if (!z.string().uuid().safeParse(orgId).success) return { message: "Business not found." };
  await db
    .from("organizations")
    .update({ email_paused_at: null, email_paused_reason: null })
    .eq("id", orgId);
  await db
    .from("admin_audit")
    .insert({ actor: user.id, action: "email_resumed", payload: { org_id: orgId } });
  revalidatePath("/admin");
  return { ok: true, message: "Sending resumed." };
}

/** £ per $ for the cost tiles. Set from a current rate; we never assume one. */
export async function saveExchangeRate(_prev: AdminState, formData: FormData): Promise<AdminState> {
  const { db, user } = await adminDb();
  const raw = String(formData.get("gbpPerUsd") ?? "").trim();
  const parsed = z.coerce.number().positive().max(10).safeParse(raw);
  if (raw && !parsed.success) return { message: "Enter a rate like 0.79." };
  const value = raw ? parsed.data! : null;
  const { error } = await db.from("app_settings").update({ gbp_per_usd: value }).eq("id", true);
  if (error) return { message: error.message };
  await db
    .from("admin_audit")
    .insert({ actor: user.id, action: "exchange_rate", payload: { gbp_per_usd: value } });
  revalidatePath("/admin");
  return { ok: true, message: "Saved." };
}

/** NG credit pack prices in whole naira. Blank = not on sale (spec §5: Joshua sets these). */
export async function saveCreditPackPrices(
  _prev: AdminState,
  formData: FormData,
): Promise<AdminState> {
  const { db, user } = await adminDb();
  const prices: Record<string, number> = {};
  for (const pack of CREDIT_PACKS) {
    const raw = String(formData.get(pack.id) ?? "")
      .replace(/[₦,\s]/g, "")
      .trim();
    if (!raw) continue;
    const v = z.coerce.number().int().min(100).max(10_000_000).safeParse(raw);
    if (!v.success) return { message: `Enter a whole naira amount for ${pack.credits} credits.` };
    prices[pack.id] = v.data;
  }
  const { error } = await db
    .from("app_settings")
    .update({ credit_pack_prices_ngn: prices })
    .eq("id", true);
  if (error) return { message: error.message };
  await db
    .from("admin_audit")
    .insert({ actor: user.id, action: "credit_pack_prices", payload: prices });
  revalidatePath("/admin");
  return { ok: true, message: "Saved." };
}

/** Clears the "paid from another country" flag after you've reviewed it. */
export async function clearBillingFlag(orgId: string): Promise<AdminState> {
  const { db, user } = await adminDb();
  const id = z.string().uuid().parse(orgId);
  await db.from("organizations").update({ billing_flag: null }).eq("id", id);
  await db
    .from("admin_audit")
    .insert({ actor: user.id, action: "billing_flag_cleared", payload: { org_id: id } });
  revalidatePath("/admin");
  return { ok: true };
}

/** Undoes a business deletion within its 30-day grace period (docs/RUNBOOK.md). */
export async function restoreOrg(orgId: string): Promise<AdminState> {
  const { db, user } = await adminDb();
  const id = z.string().uuid().parse(orgId);
  const { data, error } = await db
    .from("organizations")
    .update({ deleted_at: null, purge_after: null })
    .eq("id", id)
    .not("deleted_at", "is", null)
    .gt("purge_after", new Date().toISOString())
    .select("id");
  if (error) return { message: error.message };
  if (!data?.length) return { message: "Too late to restore: it has been, or is being, erased." };
  await db
    .from("admin_audit")
    .insert({ actor: user.id, action: "org_restored", payload: { org_id: id } });
  revalidatePath("/admin");
  return { ok: true, message: "Restored." };
}
