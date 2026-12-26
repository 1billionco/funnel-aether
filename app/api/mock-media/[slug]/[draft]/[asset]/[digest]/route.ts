import { createHash } from "node:crypto";
import { z } from "zod";
import { requireOrg } from "@/lib/auth/session";
import { can } from "@/lib/credits/plans";
import { createSupabaseServiceClient } from "@/lib/db/service";
import {
  publishingPreviewConfigured,
  publishingPreviewAllowed,
} from "@/lib/publishing/founder-preview";

const paramsSchema = z.object({
  slug: z.string().min(1).max(100),
  draft: z.string().uuid(),
  asset: z.string().uuid(),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
});
const noCache = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
const notFound = () => new Response(null, { status: 404, headers: noCache });

export async function GET(
  _: Request,
  ctx: { params: Promise<{ slug: string; draft: string; asset: string; digest: string }> },
) {
  if (!publishingPreviewConfigured()) return notFound();
  const req = paramsSchema.safeParse(await ctx.params);
  if (!req.success) return notFound();
  const session = await requireOrg(req.data.slug);
  if (!publishingPreviewAllowed(session)) return notFound();
  const { org, user } = session;
  if (!can(org, "social_assets")) return notFound();
  const svc = createSupabaseServiceClient();
  if (!svc) return notFound();
  const { data, error } = await svc.rpc("read_mock_media", {
    p_org: org.id,
    p_actor: user.id,
    p_draft: req.data.draft,
    p_asset: req.data.asset,
    p_digest: req.data.digest,
  });
  if (error || !data) return notFound();
  const png = Buffer.from(data, "base64");
  if (
    png.length < 45 ||
    png.length > 524288 ||
    png.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a" ||
    createHash("sha256").update(png).digest("hex") !== req.data.digest
  )
    return notFound();
  return new Response(new Uint8Array(png), {
    headers: { ...noCache, "Content-Type": "image/png" },
  });
}
