"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { z } from "zod";

import { track } from "@/lib/analytics/events";
import { canEdit, requireOrg } from "@/lib/auth/session";
import { getPrimaryBrand } from "@/lib/brands";
import { audienceQuery } from "@/lib/campaigns/queries";
import { activationBlockers, audienceSchema, canEmail, readAudience } from "@/lib/campaigns/rules";
import { createSupabaseServiceClient } from "@/lib/db/service";
import { withOrg } from "@/lib/db/with-org";
import { dispatchDueSends } from "@/lib/email/dispatch";
import { deliveryMode, deliveryUnavailable } from "@/lib/email/readiness";
import { parseEnv } from "@/lib/env";

export interface CampaignActionState {
  ok?: boolean;
  message?: string;
  errors?: Record<string, string>;
  blockers?: string[];
}

const uuid = z.string().uuid();

/** Owners and editors build and run campaigns; reviewers approve the emails in Review. */
async function editor(slug: string) {
  const ctx = await requireOrg(slug);
  if (!canEdit(ctx.role)) throw new Error("Only owners and editors can change campaigns.");
  const svc = createSupabaseServiceClient();
  if (!svc) throw new Error("Campaigns need SUPABASE_SERVICE_ROLE_KEY on the server.");
  return { ...ctx, svc, scoped: withOrg(svc, ctx.org.id) };
}

function fail(e: unknown): CampaignActionState {
  return {
    ok: false,
    message: e instanceof Error ? e.message : "Something went wrong. Please try again.",
  };
}

const detailsSchema = z.object({
  name: z.string().trim().min(1, "Give your campaign a name.").max(120),
  goal: z.string().trim().max(600).optional(),
  aiFooter: z.boolean(),
  audience: audienceSchema,
});

function readDetails(formData: FormData) {
  return detailsSchema.safeParse({
    name: formData.get("name"),
    goal: formData.get("goal") || undefined,
    aiFooter: formData.get("aiFooter") === "on",
    audience: {
      bands: formData.getAll("bands"),
      statuses: formData.getAll("statuses"),
      sources: formData.getAll("sources"),
      formId: formData.get("formId") || null,
    },
  });
}

function issues(error: z.ZodError) {
  const out: Record<string, string> = {};
  for (const i of error.issues) out[String(i.path[0] ?? "form")] ??= i.message;
  return out;
}

export async function createCampaign(
  slug: string,
  _prev: CampaignActionState,
  formData: FormData,
): Promise<CampaignActionState> {
  let id: string;
  try {
    const parsed = readDetails(formData);
    if (!parsed.success) return { ok: false, errors: issues(parsed.error) };
    const { scoped, org, db, user } = await editor(slug);
    const brand = await getPrimaryBrand(db, org.id);
    if (!brand) return { ok: false, message: "Set up your brand first." };
    id = crypto.randomUUID();
    const { error } = await scoped.insert("campaigns", {
      id,
      brand_id: brand.id,
      name: parsed.data.name,
      goal: parsed.data.goal ?? null,
      ai_footer: parsed.data.aiFooter,
      audience_filter: parsed.data.audience,
      created_by: user.id,
    });
    if (error) return { ok: false, message: "We couldn't create that campaign." };
  } catch (e) {
    return fail(e);
  }
  revalidatePath(`/${slug}/campaigns`);
  redirect(`/${slug}/campaigns/${id}`);
}

async function editableCampaign(scoped: ReturnType<typeof withOrg>, id: string) {
  if (!uuid.safeParse(id).success) throw new Error("Campaign not found.");
  const { data } = await scoped
    .select("campaigns", "id, status")
    .eq("id", id)
    .is("deleted_at", null)
    .maybeSingle();
  if (!data) throw new Error("Campaign not found.");
  if (data.status === "active" || data.status === "completed")
    throw new Error("Pause the campaign before changing it.");
  return data as { id: string; status: string };
}

export async function updateCampaign(
  slug: string,
  id: string,
  _prev: CampaignActionState,
  formData: FormData,
): Promise<CampaignActionState> {
  try {
    const parsed = readDetails(formData);
    if (!parsed.success) return { ok: false, errors: issues(parsed.error) };
    const { scoped } = await editor(slug);
    await editableCampaign(scoped, id);
    await scoped
      .update("campaigns", {
        name: parsed.data.name,
        goal: parsed.data.goal ?? null,
        ai_footer: parsed.data.aiFooter,
        audience_filter: parsed.data.audience,
      })
      .eq("id", id);
    revalidatePath(`/${slug}/campaigns/${id}`);
    return { ok: true, message: "Saved." };
  } catch (e) {
    return fail(e);
  }
}

export async function addStep(
  slug: string,
  id: string,
  draftId: string,
  delayHours: number,
): Promise<CampaignActionState> {
  try {
    if (
      !uuid.safeParse(draftId).success ||
      !Number.isInteger(delayHours) ||
      delayHours < 0 ||
      delayHours > 2160
    )
      return { ok: false, message: "Pick an email." };
    const { scoped } = await editor(slug);
    await editableCampaign(scoped, id);
    const { data: draft } = await scoped
      .select("drafts", "id, type")
      .eq("id", draftId)
      .maybeSingle();
    if (!draft || !["email", "campaign_step"].includes(draft.type))
      return { ok: false, message: "Only email drafts can be campaign steps." };
    const { data: last } = await scoped
      .select("campaign_steps", "position")
      .eq("campaign_id", id)
      .order("position", { ascending: false })
      .limit(1)
      .maybeSingle();
    const position = ((last as { position: number } | null)?.position ?? 0) + 1;
    const { error } = await scoped.insert("campaign_steps", {
      campaign_id: id,
      position,
      delay_hours: position === 1 ? 0 : delayHours,
      draft_id: draftId,
    });
    if (error) return { ok: false, message: "We couldn't add that email." };
    revalidatePath(`/${slug}/campaigns/${id}`);
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

export async function setStepDelay(
  slug: string,
  id: string,
  stepId: string,
  delayHours: number,
): Promise<CampaignActionState> {
  try {
    if (
      !uuid.safeParse(stepId).success ||
      !Number.isInteger(delayHours) ||
      delayHours < 0 ||
      delayHours > 2160
    )
      return { ok: false, message: "Pick a delay." };
    const { scoped } = await editor(slug);
    await editableCampaign(scoped, id);
    await scoped
      .update("campaign_steps", { delay_hours: delayHours })
      .eq("id", stepId)
      .eq("campaign_id", id);
    revalidatePath(`/${slug}/campaigns/${id}`);
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

export async function removeStep(
  slug: string,
  id: string,
  stepId: string,
): Promise<CampaignActionState> {
  try {
    if (!uuid.safeParse(stepId).success) return { ok: false, message: "Step not found." };
    const { scoped } = await editor(slug);
    await editableCampaign(scoped, id);
    await scoped.delete("campaign_steps").eq("id", stepId).eq("campaign_id", id);
    // Renumber what's left (1, 2, 3…); two passes avoid the unique (campaign, position) clash.
    const { data: rest } = await scoped
      .select("campaign_steps", "id, position")
      .eq("campaign_id", id)
      .order("position");
    const list = (rest ?? []) as { id: string; position: number }[];
    for (const [i, s] of list.entries())
      await scoped.update("campaign_steps", { position: 1000 + i }).eq("id", s.id);
    for (const [i, s] of list.entries())
      await scoped
        .update("campaign_steps", { position: i + 1, ...(i === 0 ? { delay_hours: 0 } : {}) })
        .eq("id", s.id);
    revalidatePath(`/${slug}/campaigns/${id}`);
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

/**
 * Goes live (spec §7.4 #6): blocked until every email is approved, the
 * business address is set and the audience has people who agreed to
 * marketing emails. Enrols only those people; the dispatcher sends.
 */
export async function activateCampaign(slug: string, id: string): Promise<CampaignActionState> {
  try {
    const { scoped, svc, org, user } = await editor(slug);
    const env = parseEnv();
    const mode = deliveryMode(env);
    if (mode === "off") return { ok: false, message: deliveryUnavailable };
    const campaign = await editableCampaign(scoped, id);
    const { data: full } = await scoped
      .select("campaigns", "audience_filter")
      .eq("id", id)
      .single();
    if (!full) return { ok: false, message: "We couldn’t load the campaign audience. Try again." };
    const audience = readAudience((full as { audience_filter: unknown }).audience_filter);
    const [{ data: steps }, { count: otherActive }, { data: settings }, eligibleRes] =
      await Promise.all([
        scoped
          .select(
            "campaign_steps",
            "id, position, delay_hours, draft_id, drafts!inner(status, type, metadata, title)",
          )
          .eq("campaign_id", id)
          .order("position"),
        svc
          .from("campaigns")
          .select("id", { count: "exact", head: true })
          .eq("org_id", org.id)
          .eq("status", "active")
          .neq("id", id),
        svc.from("app_settings").select("email_sending_paused").eq("id", true).single(),
        audienceQuery(
          svc
            .from("leads")
            .select(
              "id, email, email_marketing_consent, unsubscribed_at, email_bounced_at, complained_at",
              { count: "exact" },
            ),
          org.id,
          audience,
          true,
        ).limit(10_000),
      ]);
    if (!settings || eligibleRes.error || otherActive === null || !steps)
      return {
        ok: false,
        message: "We couldn’t check your audience and sending limits. Try again.",
      };
    if (eligibleRes.count !== eligibleRes.data?.length)
      return {
        ok: false,
        message:
          "We couldn’t load the entire audience. Narrow the audience before starting this campaign.",
      };
    const stepList = (steps ?? []) as unknown as {
      id: string;
      delay_hours: number;
      draft_id: string;
      drafts: {
        status: string;
        type: string;
        metadata: Record<string, unknown>;
        title: string | null;
      };
    }[];
    const eligible = (
      (eligibleRes.data ?? []) as Parameters<typeof canEmail>[0][] & { id: string }[]
    ).filter(canEmail);
    const blockers = activationBlockers({
      org,
      steps: stepList.map((s) => ({
        draftStatus: s.drafts.status,
        draftType: s.drafts.type,
        hasSubject: !!(s.drafts.metadata?.subject || s.drafts.title),
      })),
      eligibleCount: eligible.length,
      otherActiveCampaigns: otherActive ?? 0,
      globalSendingPaused: !!settings?.email_sending_paused,
    });
    if (blockers.length) return { ok: false, blockers, message: "This campaign isn't ready yet." };

    const firstAt = new Date(Date.now() + stepList[0]!.delay_hours * 3_600_000).toISOString();
    const rows = (eligible as unknown as { id: string }[]).map((l) => ({
      campaign_id: id,
      lead_id: l.id,
      next_position: 1,
      next_send_at: firstAt,
    }));
    for (let i = 0; i < rows.length; i += 500) {
      const { error } = await svc.from("campaign_enrollments").upsert(
        rows.slice(i, i + 500).map((r) => ({ ...r, org_id: org.id })),
        {
          onConflict: "campaign_id,lead_id",
          ignoreDuplicates: true,
        },
      );
      if (error) throw new Error("We couldn't add your audience. Please try again.");
    }
    const { data: activated, error: activationError } = await scoped
      .update("campaigns", {
        status: "active",
        activated_at: new Date().toISOString(),
        activated_by: user.id,
        paused_reason: null,
      })
      .eq("id", id)
      .eq("status", campaign.status)
      .is("deleted_at", null)
      .select("id")
      .maybeSingle();
    if (activationError || !activated)
      return {
        ok: false,
        message: "Campaign status changed or could not be saved. Refresh and try again.",
      };
    // Audit: the human decision that lets these approved emails go out.
    await scoped.insert(
      "approval_events",
      stepList.map((s) => ({
        draft_id: s.draft_id,
        actor: user.id,
        action: "send" as const,
        note: `Campaign activated (${rows.length} people)`,
      })),
    );
    await track(
      {
        name: "campaign_activated",
        orgId: org.id,
        userId: user.id,
        props: {
          campaign_id: id,
          steps: stepList.length,
          audience: rows.length,
          resumed: campaign.status === "paused",
        },
      },
      svc,
    );
    // Send anything due straight away rather than waiting for the next scheduled run.
    const origin = env.NEXT_PUBLIC_SITE_URL;
    if (mode === "live" && origin)
      after(async () => {
        try {
          await dispatchDueSends(svc, { origin, limit: 50, senderEnv: env });
        } catch {
          console.error("Immediate campaign dispatch failed. Scheduled worker will retry.");
        }
      });
    revalidatePath(`/${slug}`, "layout");
    return {
      ok: true,
      message:
        mode === "test"
          ? "Test campaign started. No real emails will be sent."
          : "Campaign activated. Eligible recipients are scheduled for delivery.",
    };
  } catch (e) {
    return fail(e);
  }
}

export async function pauseCampaign(slug: string, id: string): Promise<CampaignActionState> {
  try {
    if (!uuid.safeParse(id).success) return { ok: false, message: "Campaign not found." };
    const { scoped } = await editor(slug);
    const { data: paused, error } = await scoped
      .update("campaigns", { status: "paused", paused_reason: "Paused by you" })
      .eq("id", id)
      .eq("status", "active")
      .select("id")
      .maybeSingle();
    if (error || !paused)
      return {
        ok: false,
        message: "We couldn’t confirm the pause. Refresh and check the campaign status.",
      };
    revalidatePath(`/${slug}`, "layout");
    return { ok: true, message: "Paused. Emails already handed to the provider may still arrive." };
  } catch (e) {
    return fail(e);
  }
}

export async function deleteCampaign(slug: string, id: string): Promise<CampaignActionState> {
  try {
    const { scoped } = await editor(slug);
    await editableCampaign(scoped, id);
    await scoped.update("campaigns", { deleted_at: new Date().toISOString() }).eq("id", id);
  } catch (e) {
    return fail(e);
  }
  revalidatePath(`/${slug}/campaigns`);
  redirect(`/${slug}/campaigns`);
}

/** Adds one person to a live campaign (from their lead page), if they agreed to marketing emails. */
export async function enrollLead(
  slug: string,
  campaignId: string,
  leadId: string,
): Promise<CampaignActionState> {
  try {
    if (!uuid.safeParse(campaignId).success || !uuid.safeParse(leadId).success)
      return { ok: false, message: "Pick a campaign." };
    const { scoped } = await editor(slug);
    const mode = deliveryMode();
    if (mode === "off") return { ok: false, message: deliveryUnavailable };
    const [{ data: campaign }, { data: lead }, { data: first }] = await Promise.all([
      scoped
        .select("campaigns", "status")
        .eq("id", campaignId)
        .is("deleted_at", null)
        .maybeSingle(),
      scoped
        .select(
          "leads",
          "id, email, email_marketing_consent, unsubscribed_at, email_bounced_at, complained_at",
        )
        .eq("id", leadId)
        .maybeSingle(),
      scoped
        .select("campaign_steps", "delay_hours")
        .eq("campaign_id", campaignId)
        .eq("position", 1)
        .maybeSingle(),
    ]);
    if (!campaign || (campaign as { status: string }).status !== "active")
      return { ok: false, message: "That campaign isn't live." };
    if (!lead || !canEmail(lead as Parameters<typeof canEmail>[0]))
      return {
        ok: false,
        message: "They haven't agreed to marketing emails, so they can't join a campaign.",
      };
    const { error } = await scoped.insert("campaign_enrollments", {
      campaign_id: campaignId,
      lead_id: leadId,
      next_position: 1,
      next_send_at: new Date(
        Date.now() + ((first as { delay_hours: number } | null)?.delay_hours ?? 0) * 3_600_000,
      ).toISOString(),
    });
    if (error)
      return {
        ok: false,
        message:
          error.code === "23505" ? "They're already in that campaign." : "We couldn't add them.",
      };
    revalidatePath(`/${slug}/leads/${leadId}`);
    return {
      ok: true,
      message:
        mode === "test"
          ? "Added to the test campaign. No real emails will be sent."
          : "Added to the campaign schedule.",
    };
  } catch (e) {
    return fail(e);
  }
}
