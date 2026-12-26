/** Creates one fictional, pending LinkedIn image draft in the local demo org.
 * Never uses hosted services, paid APIs, remote URLs or a business's real assets.
 */
import sharp from "sharp";
import { createSupabaseServiceClient } from "../lib/db/service";
import { mockPublishingEnabled } from "../lib/publishing/mock-mode";
import { canonicalMockMedia } from "../lib/publishing/mock-media";

const title = "Bookkeeping checklist — fictional visual demo";

async function main() {
  if (!mockPublishingEnabled())
    throw new Error("Local mock publishing must be explicitly enabled.");
  const db = createSupabaseServiceClient();
  if (!db) throw new Error("Missing local configuration.");
  const { data: org, error: orgError } = await db
    .from("organizations")
    .select("id,created_by")
    .eq("slug", "hartley-co-advisory")
    .eq("is_demo", true)
    .eq("status", "active")
    .eq("plan", "growth")
    .is("deleted_at", null)
    .single();
  if (orgError || !org || !org.created_by) throw new Error("Seed the fictional Growth demo first.");
  const { data: owner, error: ownerError } = await db
    .from("memberships")
    .select("user_id")
    .eq("org_id", org.id)
    .eq("user_id", org.created_by)
    .eq("role", "owner")
    .single();
  if (ownerError || !owner) throw new Error("Demo owner unavailable.");
  const { data: brand, error: brandError } = await db
    .from("brands")
    .select("id")
    .eq("org_id", org.id)
    .is("deleted_at", null)
    .limit(1)
    .single();
  if (brandError || !brand) throw new Error("Demo brand unavailable.");
  const { data: exists, error: existsError } = await db
    .from("drafts")
    .select("id,metadata")
    .eq("org_id", org.id)
    .eq("brand_id", brand.id)
    .eq("title", title)
    .limit(1)
    .maybeSingle();
  if (existsError) throw existsError;
  if (exists) {
    if (
      !exists.metadata ||
      typeof exists.metadata !== "object" ||
      !("mock_media" in exists.metadata)
    )
      throw new Error(
        "The demo draft already exists without an image; attach the approved image in Review. No existing draft was changed.",
      );
    console.log("Visual demo already exists with an image; no changes made.");
    return;
  }

  // Trusted, fixed template. No interpolation of tenant/user-supplied markup.
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="900" viewBox="0 0 900 900"><rect width="900" height="900" fill="#193b55"/><rect x="72" y="72" width="756" height="756" rx="24" fill="#f8f5ee"/><rect x="112" y="118" width="78" height="8" rx="4" fill="#2b857a"/><g font-family="sans-serif"><text x="112" y="180" font-size="27" font-weight="bold" fill="#193b55">HARTLEY &amp; CO. ADVISORY</text><text x="112" y="300" font-size="72" font-weight="bold" fill="#193b55">Books in</text><text x="112" y="383" font-size="72" font-weight="bold" fill="#193b55">order?</text><g font-size="36" fill="#193b55"><circle cx="129" cy="477" r="10" fill="#2b857a"/><text x="158" y="489">Gather your invoices</text><circle cx="129" cy="552" r="10" fill="#2b857a"/><text x="158" y="564">Save your receipts</text><circle cx="129" cy="627" r="10" fill="#2b857a"/><text x="158" y="639">Review your records</text></g><rect x="112" y="706" width="676" height="50" rx="6" fill="#dbece8"/><text x="135" y="739" font-size="21" fill="#193b55">FICTIONAL DEMO • NOT FINANCIAL ADVICE</text></g></svg>`;
  const png = await sharp(Buffer.from(svg)).png().toBuffer();
  const image = await canonicalMockMedia(
    new File([new Uint8Array(png)], "fictional-checklist.png", { type: "image/png" }),
  );
  const { data: draft, error } = await db
    .from("drafts")
    .insert({
      org_id: org.id,
      brand_id: brand.id,
      type: "social_post",
      channel: "linkedin",
      title,
      body: "A tidy set of records makes bookkeeping easier. Start by gathering your invoices, saving receipts and reviewing your records. Which part of your routine needs a little attention?",
      metadata: { hashtags: ["#Bookkeeping"] },
      status: "pending",
      is_mock: true,
      created_by: owner.user_id,
    })
    .select("id,updated_at")
    .single();
  if (error || !draft) throw error ?? new Error("Unable to create fictional draft.");
  const { data: changed, error: attachError } = await db.rpc("set_mock_media", {
    p_org: org.id,
    p_draft: draft.id,
    p_actor: owner.user_id,
    p_expected_updated_at: draft.updated_at,
    p_png: image.png,
    p_width: image.width,
    p_height: image.height,
    p_alt:
      "Fictional Hartley bookkeeping checklist: gather invoices, save receipts, review records.",
  });
  if (attachError || changed !== true)
    throw attachError ?? new Error("Unable to attach the demo image.");
  console.log(
    "Created a pending fictional LinkedIn draft with an image. Human review is still required.",
  );
}

void main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
