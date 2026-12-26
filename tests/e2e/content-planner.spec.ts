import { expect, test } from "@playwright/test";
import {
  onboardedTenant,
  serviceClient,
  signInWithPassword,
  expectNoHorizontalOverflow,
} from "./fixtures";
import { localSupabaseEnv } from "../support/local-env";

const base = process.env.E2E_BASE_URL;
const localApp = base ? /^http:\/\/(127\.0\.0\.1|localhost):\d+\/?$/.test(base) : false;
test.skip(
  process.env.AETHER_MOCK_PUBLISHING !== "1" ||
    !localApp ||
    ["ANTHROPIC_API_KEY", "GEMINI_API_KEY", "VOYAGE_API_KEY"].some((key) =>
      process.env[key]?.trim(),
    ),
  "Requires explicitly enabled local dev app, synthetic data and no model keys.",
);

test.beforeEach(() => {
  const url = new URL(localSupabaseEnv().url);
  if (
    url.protocol !== "http:" ||
    !["127.0.0.1", "localhost"].includes(url.hostname) ||
    url.port !== "54321"
  )
    throw new Error("Disposable local database required.");
});

async function growthTenant(tag: string) {
  const t = await onboardedTenant(tag);
  expect(
    (await serviceClient().from("organizations").update({ plan: "growth" }).eq("id", t.org.id))
      .error,
  ).toBeNull();
  return t;
}

test("plan seven days, select a suggested post, and only create a draft after Generate", async ({
  page,
}) => {
  const t = await growthTenant("planner");
  const svc = serviceClient();
  const untrusted = "<script>alert('brand')</script>";
  expect(
    (await svc.from("brands").update({ name: untrusted }).eq("id", t.brand.id)).error,
  ).toBeNull();
  await signInWithPassword(page, t.email);
  await page.goto(`/${t.org.slug}/create`);
  await page.getByRole("link", { name: "Plan a week (local test)" }).click();
  await expect(page.getByRole("heading", { name: "Content plan" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Planning basis" })).toContainText(untrusted);
  await expect(page.getByLabel("Who are you reaching?")).toHaveValue("Small firms in Kent");
  await expect(page.getByLabel("What do you offer?")).toHaveValue("Bookkeeping and tax returns");
  await page.getByLabel("Specific objective").fill("Encourage new bookkeeping enquiries");
  await page.getByRole("checkbox", { name: "Instagram" }).check();
  await page.getByRole("checkbox", { name: "TikTok" }).check();
  await page.getByRole("button", { name: "Build seven-day plan" }).click();
  await expect(page.getByTestId("plan-day")).toHaveCount(7);
  await expect(page.getByRole("button", { name: "Prepare draft" })).toHaveCount(3);
  await expect(page.getByText("No planned post.", { exact: false })).toHaveCount(4);
  await expect(
    page.getByText("Concept only — prepare the asset separately", { exact: false }),
  ).toBeVisible();
  await expectNoHorizontalOverflow(page);
  const before = await svc
    .from("drafts")
    .select("id", { count: "exact", head: true })
    .eq("org_id", t.org.id);
  expect(before.error).toBeNull();
  expect(before.count).toBe(0);

  await page.getByRole("button", { name: "Prepare draft" }).first().click();
  await expect(page.getByRole("heading", { name: "Prepare selected draft" })).toBeVisible();
  const studio = page.getByRole("region", { name: "Prepare selected draft" });
  await expect(studio.getByLabel("What should it achieve?")).toHaveValue(
    /Encourage new bookkeeping enquiries/,
  );
  await expect(studio.getByRole("checkbox", { name: "LinkedIn" })).toBeChecked();
  const still = await svc
    .from("drafts")
    .select("id", { count: "exact", head: true })
    .eq("org_id", t.org.id);
  expect(still.count).toBe(0);
  await studio.getByRole("button", { name: "Generate" }).click();
  await expect(studio.getByRole("link", { name: "Open in Review" })).toBeVisible({
    timeout: 20_000,
  });
  const draft = await svc
    .from("drafts")
    .select("status,posted_at,channel,is_mock")
    .eq("org_id", t.org.id)
    .single();
  expect(draft.error).toBeNull();
  expect(draft.data).toEqual({
    status: "pending",
    posted_at: null,
    channel: "linkedin",
    is_mock: true,
  });
  await expectNoHorizontalOverflow(page);
});

test("unauthorised tenants, inactive businesses and inactive brands cannot obtain a plan", async ({
  page,
}) => {
  const t = await growthTenant("planner-owner");
  const other = await growthTenant("planner-other");
  const svc = serviceClient();
  await page.goto(`/${t.org.slug}/plan`);
  await expect(page).toHaveURL(/\/sign-in/);
  await signInWithPassword(page, other.email);
  expect((await page.goto(`/${t.org.slug}/plan`))?.status()).toBe(404);
  await expect(page.getByText(t.brand.name, { exact: true })).toHaveCount(0);
  expect(
    (await svc.from("organizations").update({ status: "dormant" }).eq("id", other.org.id)).error,
  ).toBeNull();
  await page.goto(`/${other.org.slug}/plan`);
  // A streamed Next.js shell may already have sent HTTP 200 before rendering notFound.
  await expect(page.getByRole("heading", { name: "We couldn't find that page" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Build seven-day plan" })).toHaveCount(0);
  expect(
    (await svc.from("organizations").update({ status: "active" }).eq("id", other.org.id)).error,
  ).toBeNull();
  expect(
    (
      await svc
        .from("brands")
        .update({ deleted_at: new Date().toISOString() })
        .eq("id", other.brand.id)
    ).error,
  ).toBeNull();
  await page.goto(`/${other.org.slug}/plan`);
  await expect(page.getByText("Set up your brand first")).toBeVisible();
  await expect(page.getByRole("button", { name: "Build seven-day plan" })).toHaveCount(0);
});

test("free plans and reviewers do not receive a planning entry point", async ({ page }) => {
  const t = await growthTenant("planner-reviewer");
  const svc = serviceClient();
  await signInWithPassword(page, t.email);
  expect(
    (await svc.from("organizations").update({ plan: "free" }).eq("id", t.org.id)).error,
  ).toBeNull();
  await page.goto(`/${t.org.slug}/create`);
  await expect(page.getByRole("link", { name: "Plan a week (local test)" })).toHaveCount(0);
  await page.goto(`/${t.org.slug}/plan`);
  await expect(page.getByRole("heading", { name: "We couldn't find that page" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Build seven-day plan" })).toHaveCount(0);
  expect(
    (await svc.from("organizations").update({ plan: "advanced" }).eq("id", t.org.id)).error,
  ).toBeNull();
  expect(
    (
      await svc
        .from("memberships")
        .update({ role: "reviewer" })
        .eq("org_id", t.org.id)
        .eq("user_id", t.id)
    ).error,
  ).toBeNull();
  await page.goto(`/${t.org.slug}/create`);
  await expect(page.getByRole("link", { name: "Plan a week (local test)" })).toHaveCount(0);
  await page.goto(`/${t.org.slug}/plan`);
  await expect(page.getByRole("heading", { name: "We couldn't find that page" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Build seven-day plan" })).toHaveCount(0);
});

test("server rejects a stale or foreign planned-draft handoff", async ({ page }) => {
  const t = await growthTenant("planner-stale");
  const other = await growthTenant("planner-foreign");
  const svc = serviceClient();
  await signInWithPassword(page, t.email);
  const payload = {
    org: t.org.slug,
    brandId: other.brand.id,
    fromContentPlan: true,
    type: "social_post",
    channel: "linkedin",
    variants: 1,
    brief: { goal: "Share a helpful tip" },
  };
  const cross = await page.request.post("/api/generate", { data: payload });
  expect(cross.status()).toBe(404);
  expect(
    (await svc.from("organizations").update({ status: "dormant" }).eq("id", t.org.id)).error,
  ).toBeNull();
  const stale = await page.request.post("/api/generate", {
    data: { ...payload, brandId: t.brand.id },
  });
  expect(stale.status()).toBe(403);
  expect((await stale.json()).error).toBe("planner_unavailable");
  const untouched = await svc
    .from("drafts")
    .select("id", { count: "exact", head: true })
    .eq("org_id", t.org.id);
  expect(untouched.count).toBe(0);
});
