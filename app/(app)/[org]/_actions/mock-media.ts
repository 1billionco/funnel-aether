"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireOrg, canEdit } from "@/lib/auth/session";
import { can } from "@/lib/credits/plans";
import { createSupabaseServiceClient } from "@/lib/db/service";
import {
  publishingPreviewConfigured,
  publishingPreviewAllowed,
} from "@/lib/publishing/founder-preview";
import { canonicalMockMedia } from "@/lib/publishing/mock-media";

const requestSchema = z.object({
  draft: z.string().uuid(),
  updated: z.iso.datetime({ offset: true }),
});
const unavailable = { ok: false, message: "Mock media unavailable." };

export async function changeMockMedia(slug: string, data: FormData) {
  if (!publishingPreviewConfigured()) return unavailable;
  const req = requestSchema.safeParse({ draft: data.get("draft"), updated: data.get("updated") });
  if (!req.success) return unavailable;
  const session = await requireOrg(slug);
  if (!publishingPreviewAllowed(session)) return unavailable;
  const { org, user, role } = session;
  if (!canEdit(role) || !can(org, "social_assets")) return unavailable;
  const svc = createSupabaseServiceClient();
  if (!svc) return unavailable;
  let image: Awaited<ReturnType<typeof canonicalMockMedia>> | null = null;
  let alt: string | null = null;
  if (data.get("remove") !== "true") {
    const file = data.get("file");
    const parsed = z.string().trim().min(1).max(500).safeParse(data.get("alt"));
    if (!(file instanceof File) || !parsed.success || data.get("rights") !== "yes")
      return {
        ok: false,
        message: "Select an approved image, enter alt text and confirm permission.",
      };
    try {
      image = await canonicalMockMedia(file);
    } catch {
      return { ok: false, message: "Use a valid single PNG or JPEG under 512 KB and 2048 × 2048." };
    }
    alt = parsed.data;
  }
  const { data: changed, error } = await svc.rpc("set_mock_media", {
    p_org: org.id,
    p_draft: req.data.draft,
    p_actor: user.id,
    p_expected_updated_at: req.data.updated,
    p_png: image?.png ?? null,
    p_width: image?.width ?? null,
    p_height: image?.height ?? null,
    p_alt: alt,
  });
  if (error || changed !== true)
    return {
      ok: false,
      message: "The draft changed, or its preview media limit was reached. Refresh and review.",
    };
  revalidatePath(`/${org.slug}/review`);
  return { ok: true, message: "Image updated. Review and approve the draft again." };
}

const approveSchema = z
  .object({
    draft: z.string().uuid(),
    updated: z.iso.datetime({ offset: true }),
    title: z.string().max(200).nullable(),
    body: z.string().max(40000),
    metadata: z.json(),
    confirmed: z.literal(true),
  })
  .strict();
export async function approveReviewedMockMedia(slug: string, raw: unknown) {
  if (!publishingPreviewConfigured()) return unavailable;
  const req = approveSchema.safeParse(raw);
  if (!req.success) return unavailable;
  const session = await requireOrg(slug);
  if (!publishingPreviewAllowed(session)) return unavailable;
  const { org, user, role } = session;
  if (!["owner", "editor", "reviewer"].includes(role) || !can(org, "social_assets"))
    return unavailable;
  const svc = createSupabaseServiceClient();
  if (!svc) return unavailable;
  const { data, error } = await svc.rpc("approve_mock_media", {
    p_org: org.id,
    p_actor: user.id,
    p_draft: req.data.draft,
    p_expected_updated_at: req.data.updated,
    p_title: req.data.title,
    p_body: req.data.body,
    p_metadata: req.data.metadata,
  });
  if (error || data !== true)
    return { ok: false, message: "The draft or image changed. Refresh and review it again." };
  revalidatePath(`/${org.slug}/review`);
  return { ok: true, message: "Exact image and draft approved. Nothing was posted." };
}
