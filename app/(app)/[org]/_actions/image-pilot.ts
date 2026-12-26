"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireOrg } from "@/lib/auth/session";
import { can } from "@/lib/credits/plans";
import { createSupabaseServiceClient } from "@/lib/db/service";
import {
  PILOT_SLUG,
  imagePilotProvider,
  buildImagePrompt,
  reservePilotAttempt,
  generatePilotImage,
} from "@/lib/publishing/image-pilot";
import { mockPublishingEnabled } from "@/lib/publishing/mock-mode";
import { hostedPreviewAllowed, hostedPreviewConfig } from "@/lib/publishing/founder-preview";
import { queueHostedImage, hostedImageConfigured } from "@/lib/publishing/hosted-image";

const schema = z
  .object({
    draft: z.string().uuid(),
    updated: z.iso.datetime({ offset: true }),
    direction: z.string().trim().min(3).max(300),
    alt: z.string().trim().min(3).max(500),
    consent: z.literal(true),
    provider: z.enum(["cloudflare", "openai"]),
  })
  .strict();

export async function generatePersonalBrandImage(slug: string, raw: unknown) {
  const unavailable = { ok: false, message: "Personal-brand image preview unavailable." };
  if ((!mockPublishingEnabled() && !hostedPreviewConfig()) || slug !== PILOT_SLUG)
    return unavailable;
  const request = schema.safeParse(raw);
  if (!request.success) return unavailable;
  const session = await requireOrg(slug);
  const { org, db, user, role } = session;
  const hosted = hostedPreviewAllowed(session);
  if (!mockPublishingEnabled() && !hosted) return unavailable;
  if (
    org.slug !== PILOT_SLUG ||
    !org.is_demo ||
    org.status !== "active" ||
    role !== "owner" ||
    !can(org, "social_assets")
  )
    return unavailable;
  if (
    hosted
      ? request.data.provider !== "cloudflare" || !hostedImageConfigured()
      : imagePilotProvider() !== request.data.provider
  )
    return {
      ok: false,
      message:
        "The selected image API is not configured. The preview permits one explicitly approved Free trial.",
    };
  const { data: d, error } = await db
    .from("drafts")
    .select("id,brand_id,type,channel,status,title,body,updated_at,posted_at,sent_at")
    .eq("org_id", org.id)
    .eq("id", request.data.draft)
    .maybeSingle();
  if (
    error ||
    !d ||
    d.type !== "social_post" ||
    d.channel !== "linkedin" ||
    !["pending", "partial", "rejected"].includes(d.status) ||
    d.posted_at ||
    d.sent_at ||
    d.updated_at !== request.data.updated
  )
    return { ok: false, message: "Draft unavailable or changed. Refresh and review first." };
  const { data: brand, error: brandError } = await db
    .from("brands")
    .select("name,audience,offer")
    .eq("org_id", org.id)
    .eq("id", d.brand_id)
    .is("deleted_at", null)
    .maybeSingle();
  const svc = createSupabaseServiceClient();
  if (brandError || !brand || !svc) return unavailable;
  if (hosted)
    return queueHostedImage(svc, {
      orgId: org.id,
      actor: user.id,
      draftId: d.id,
      brandId: d.brand_id,
      updated: d.updated_at,
      direction: request.data.direction,
      alt: request.data.alt,
    });
  try {
    await reservePilotAttempt();
  } catch {
    return {
      ok: false,
      message:
        "The one-image trial has already been attempted. No further image requests will be made.",
    };
  }
  try {
    const image = await generatePilotImage(
      buildImagePrompt({
        brandName: brand.name,
        audience: brand.audience ?? "",
        offer: brand.offer ?? "",
        title: d.title ?? "",
        body: d.body,
        direction: request.data.direction,
      }),
      user.id,
      request.data.provider,
    );
    // Reuses the atomic, org-scoped attachment and exact approval gates.
    const { data: changed, error: attachError } = await svc.rpc("set_mock_media", {
      p_org: org.id,
      p_draft: d.id,
      p_actor: user.id,
      p_expected_updated_at: d.updated_at,
      p_png: image.png,
      p_width: image.width,
      p_height: image.height,
      p_alt: request.data.alt,
    });
    if (attachError || changed !== true)
      return {
        ok: false,
        message: "Image returned but draft changed. No attachment or publishing action was made.",
      };
    revalidatePath(`/${org.slug}/review`);
    return {
      ok: true,
      message:
        "AI image attached. Check the image and alt text, then approve. Nothing has been posted.",
    };
  } catch {
    return {
      ok: false,
      message:
        "Image provider or decoding failed. The trial will not retry automatically; check provider usage.",
    };
  }
}
