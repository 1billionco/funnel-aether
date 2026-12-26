/** Adds a separate local workspace to the existing demo login. No reset or hosted API calls. */
import { createSupabaseServiceClient } from "../lib/db/service";
import { ensureCreditGrant } from "../lib/credits/ledger";
import { mockPublishingEnabled } from "../lib/publishing/mock-mode";
import { PILOT_SLUG } from "../lib/publishing/image-pilot";

async function main() {
  if (!mockPublishingEnabled()) throw new Error("Local isolated stack required.");
  const db = createSupabaseServiceClient();
  if (!db) throw new Error("Local database unavailable.");
  const { data: original, error: originalError } = await db
    .from("organizations")
    .select("id,created_by")
    .eq("slug", "hartley-co-advisory")
    .eq("is_demo", true)
    .is("deleted_at", null)
    .single();
  if (originalError || !original?.created_by) throw new Error("Demo owner unavailable.");
  const actor = original.created_by;
  const { data: owner } = await db
    .from("memberships")
    .select("user_id")
    .eq("org_id", original.id)
    .eq("role", "owner")
    .eq("user_id", actor)
    .single();
  if (!owner) throw new Error("Demo membership unavailable.");
  const { data: initialorg, error: orgError } = await db
    .from("organizations")
    .select("*")
    .eq("slug", PILOT_SLUG)
    .maybeSingle();
  if (orgError) throw orgError;
  let org = initialorg;
  if (!org) {
    const inserted = await db
      .from("organizations")
      .insert({
        name: "Joshua Adoghe Personal Brand",
        slug: PILOT_SLUG,
        market: "UK",
        currency: "GBP",
        timezone: "Europe/London",
        plan: "growth",
        is_demo: true,
        status: "active",
        created_by: actor,
        onboarding_completed_at: new Date().toISOString(),
      })
      .select()
      .single();
    if (inserted.error || !inserted.data)
      throw inserted.error ?? new Error("Workspace unavailable.");
    org = inserted.data;
  }
  if (
    org.created_by !== actor ||
    !org.is_demo ||
    org.deleted_at ||
    org.plan !== "growth" ||
    org.status !== "active"
  )
    throw new Error("Existing workspace does not match the local pilot.");
  const { data: membership, error: membershipError } = await db
    .from("memberships")
    .select("role")
    .eq("org_id", org.id)
    .eq("user_id", actor)
    .maybeSingle();
  if (membershipError) throw membershipError;
  if (!membership) {
    const { error } = await db
      .from("memberships")
      .insert({ org_id: org.id, user_id: actor, role: "owner" });
    if (error) throw error;
  } else if (membership.role !== "owner") throw new Error("Existing membership is not owner.");
  const { data: initialbrand, error: brandError } = await db
    .from("brands")
    .select("id")
    .eq("org_id", org.id)
    .is("deleted_at", null)
    .limit(1)
    .maybeSingle();
  if (brandError) throw brandError;
  let brand = initialbrand;
  if (!brand) {
    const inserted = await db
      .from("brands")
      .insert({
        org_id: org.id,
        name: "Joshua Adoghe",
        industry: "Digital marketing and marketing technology",
        audience: "Marketing leaders, recruiters, founders and B2B professionals in the UK",
        offer:
          "Practical insights on digital marketing, content strategy, SEO and responsible human–AI workflows.",
        website_url: "https://joshuaadoghe.netlify.app/",
        do_say: ["plain English", "human oversight", "practical marketing", "evidence-led"],
        dont_say: ["guaranteed results", "fully autonomous"],
        compliance_rules: [
          "Do not invent results, clients, credentials, or endorsements.",
          "Do not imply the beta is a launched commercial service.",
        ],
        tone_sliders: {
          formal_casual: 45,
          playful_serious: 70,
          concise_detailed: 55,
          bold_reassuring: 65,
        },
        primary_language: "en-GB",
      })
      .select("id")
      .single();
    if (inserted.error || !inserted.data) throw inserted.error ?? new Error("Brand unavailable.");
    brand = inserted.data;
  }
  await ensureCreditGrant(db, org);
  const title = "The human checkpoint in AI marketing";
  const { data: initialdraft, error: draftError } = await db
    .from("drafts")
    .select("id")
    .eq("org_id", org.id)
    .eq("brand_id", brand.id)
    .eq("title", title)
    .limit(1)
    .maybeSingle();
  if (draftError) throw draftError;
  let draft = initialdraft;
  if (!draft) {
    const inserted = await db
      .from("drafts")
      .insert({
        org_id: org.id,
        brand_id: brand.id,
        created_by: actor,
        type: "social_post",
        channel: "linkedin",
        title,
        body: "AI can accelerate marketing without replacing human judgement. A useful workflow starts with a clear objective, creates content in the brand’s voice, and gives a human the final say before anything goes live. That is the principle I have been exploring with Funnel Aether. Where would you put the human checkpoint in your marketing workflow?",
        metadata: { hashtags: ["#DigitalMarketing", "#AI", "#ContentStrategy"] },
        status: "pending",
        is_mock: true,
      })
      .select("id")
      .single();
    if (inserted.error || !inserted.data) throw inserted.error ?? new Error("Draft unavailable.");
    draft = inserted.data;
  }
  console.log(
    "Personal brand pilot: http://127.0.0.1:3100/" +
      PILOT_SLUG +
      "/review?status=all&d=" +
      draft.id,
  );
}
void main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
