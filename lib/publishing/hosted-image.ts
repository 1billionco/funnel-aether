import type { ServiceSupabase } from "@/lib/db/service";
import { hostedPreviewAllowed, hostedPreviewConfig } from "./founder-preview";
import { buildImagePrompt, generateCloudflareImage, CLOUDFLARE_MODEL } from "./image-pilot";
import { BACKGROUND_SECRET_HEADER } from "@/lib/jobs/secret";
type Env = Readonly<Record<string, string | undefined>>;
type TrialInput = {
  orgId: string;
  actor: string;
  draftId: string;
  brandId: string;
  updated: string;
  direction: string;
  alt: string;
};
export function hostedImageConfigured(env: Env = process.env) {
  return (
    !!hostedPreviewConfig(env) &&
    env.AETHER_IMAGE_PILOT_PROVIDER === "cloudflare" &&
    env.AETHER_IMAGE_PILOT_CF_FREE_ONLY === "1" &&
    /^[a-f0-9]{32}$/i.test(env.AETHER_IMAGE_PILOT_CF_ACCOUNT_ID ?? "") &&
    !!env.AETHER_IMAGE_PILOT_CF_TOKEN?.trim() &&
    !!env.BACKGROUND_FN_SECRET &&
    /^https:\/\/[a-z0-9.-]+\/?$/i.test(env.NEXT_PUBLIC_SITE_URL ?? "")
  );
}
/** This branch never falls back to inline, never retries nor calls a paid provider. */
export async function queueHostedImage(
  db: ServiceSupabase,
  input: TrialInput,
  env: Env = process.env,
  request = fetch,
) {
  const config = hostedPreviewConfig(env);
  if (
    !config ||
    !hostedImageConfigured(env) ||
    config.orgId !== input.orgId ||
    config.userId !== input.actor
  )
    return { ok: false, message: "Founder image trial is not enabled." };
  const { data: job, error } = await db
    .from("founder_image_trials")
    .insert({
      org_id: input.orgId,
      draft_id: input.draftId,
      brand_id: input.brandId,
      actor: input.actor,
      expected_updated_at: input.updated,
      direction: input.direction,
      alt_text: input.alt,
    })
    .select("id")
    .single();
  if (error || !job)
    return {
      ok: false,
      message:
        error?.code === "23505"
          ? "The single founder image trial has already been reserved. No further request will be made."
          : "Could not reserve the image trial.",
    };
  try {
    const response = await request(
      env.NEXT_PUBLIC_SITE_URL!.replace(/\/$/, "") + "/.netlify/functions/founder-image-background",
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          [BACKGROUND_SECRET_HEADER]: env.BACKGROUND_FN_SECRET!,
        },
        body: JSON.stringify({ jobId: job.id }),
        redirect: "error",
        signal: AbortSignal.timeout(5000),
      },
    );
    if (response.status === 202)
      return {
        ok: true,
        message:
          "Image trial queued. Refresh Review in a minute to see the image; inspect it before approval.",
      };
  } catch {
    /* ambiguous transport: never retry */
  }
  return {
    ok: false,
    message:
      "Trial reserved but background delivery was not confirmed. Refresh Review; no retry will be made.",
  };
}
/** A conditional update is the one-shot claim; duplicate background invocations cannot call the provider. */
export async function runHostedImage(
  db: ServiceSupabase,
  jobId: string,
  env: Env,
  generate = generateCloudflareImage,
) {
  const config = hostedPreviewConfig(env);
  if (!config || !hostedImageConfigured(env)) return;
  const { data: job, error } = await db
    .from("founder_image_trials")
    .update({ state: "running", started_at: new Date().toISOString() })
    .eq("id", jobId)
    .eq("org_id", config.orgId)
    .eq("actor", config.userId)
    .eq("state", "pending")
    .select("*")
    .maybeSingle();
  if (error || !job) return;
  let state = "failed";
  try {
    const [{ data: org }, { data: member }, { data: d }, { data: brand }, { data: profile }] =
      await Promise.all([
        db
          .from("organizations")
          .select("id,created_by,is_demo,status,deleted_at,plan")
          .eq("id", job.org_id)
          .maybeSingle(),
        db
          .from("memberships")
          .select("role")
          .eq("org_id", job.org_id)
          .eq("user_id", job.actor)
          .maybeSingle(),
        db
          .from("drafts")
          .select("id,brand_id,updated_at,title,body,type,channel,status,sent_at,posted_at")
          .eq("org_id", job.org_id)
          .eq("id", job.draft_id)
          .maybeSingle(),
        db
          .from("brands")
          .select("name,audience,offer")
          .eq("org_id", job.org_id)
          .eq("id", job.brand_id)
          .is("deleted_at", null)
          .maybeSingle(),
        db.from("profiles").select("is_founder_admin").eq("user_id", job.actor).maybeSingle(),
      ]);
    if (
      !org ||
      !member ||
      !profile?.is_founder_admin ||
      !hostedPreviewAllowed({ org, user: { id: job.actor }, role: member.role }, env) ||
      !["growth", "advanced"].includes(org.plan) ||
      !d ||
      !brand ||
      d.brand_id !== job.brand_id ||
      d.updated_at !== job.expected_updated_at ||
      d.type !== "social_post" ||
      d.channel !== "linkedin" ||
      !["pending", "partial", "rejected"].includes(d.status) ||
      d.posted_at ||
      d.sent_at
    ) {
      state = "stale";
      return;
    }
    // Record the attempted Free inference before making the network call. The
    // global AI kill switch also applies to the founder preview.
    const { data: settings, error: settingsError } = await db
      .from("app_settings")
      .select("ai_kill_switch,ai_daily_budget_usd")
      .eq("id", true)
      .maybeSingle();
    if (settingsError || !settings || settings.ai_kill_switch || settings.ai_daily_budget_usd <= 0)
      return;
    const { error: auditError } = await db.from("usage_events").insert({
      org_id: job.org_id,
      user_id: job.actor,
      feature: "founder_image_preview",
      provider: "cloudflare",
      model: CLOUDFLARE_MODEL,
      est_cost_usd: 0,
      is_mock: false,
      router_reason: "single_free_founder_trial",
      ref_id: job.id,
    });
    if (auditError) return;
    const image = await generate(
      buildImagePrompt({
        brandName: brand.name,
        audience: brand.audience ?? "",
        offer: brand.offer ?? "",
        title: d.title ?? "",
        body: d.body,
        direction: job.direction,
      }),
      env,
    );
    const { data: attached, error: attachError } = await db.rpc("set_mock_media", {
      p_org: job.org_id,
      p_draft: job.draft_id,
      p_actor: job.actor,
      p_expected_updated_at: job.expected_updated_at,
      p_png: image.png,
      p_width: image.width,
      p_height: image.height,
      p_alt: job.alt_text,
    });
    state = !attachError && attached === true ? "attached" : "stale";
  } catch {
    /* No retry, no credentials or contents in logs. */
  } finally {
    await db
      .from("founder_image_trials")
      .update({ state, finished_at: new Date().toISOString() })
      .eq("id", job.id)
      .eq("org_id", job.org_id)
      .eq("state", "running");
  }
}
