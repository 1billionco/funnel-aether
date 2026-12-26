import { expect, test } from "@playwright/test";
import {
  onboardedTenant,
  serviceClient,
  signInWithPassword,
  expectNoHorizontalOverflow,
} from "./fixtures";
import { localSupabaseEnv } from "../support/local-env";

// Mock publishing deliberately cannot run under pnpm start (production).
// To run: start pnpm dev against disposable Supabase with flag enabled, set
// E2E_BASE_URL=http://127.0.0.1:3000 and the same flag for the test runner.
const base = process.env.E2E_BASE_URL;
const localApp = base ? /^http:\/\/(127\.0\.0\.1|localhost):\d+\/?$/.test(base) : false;
test.skip(
  process.env.AETHER_MOCK_PUBLISHING !== "1" || !localApp,
  "Requires explicitly enabled local dev app.",
);

test("Review: authorized image attachment requires exact media approval and scheduling", async ({
  page,
}) => {
  const dbUrl = new URL(localSupabaseEnv().url);
  if (!["127.0.0.1", "localhost"].includes(dbUrl.hostname) || dbUrl.port !== "54321")
    throw new Error("Disposable local database required.");
  const t = await onboardedTenant("mock-media-ui");
  const svc = serviceClient();
  expect(
    (await svc.from("organizations").update({ plan: "growth" }).eq("id", t.org.id)).error,
  ).toBeNull();
  const { data: d, error } = await svc
    .from("drafts")
    .insert({
      org_id: t.org.id,
      brand_id: t.brand.id,
      type: "social_post",
      channel: "linkedin",
      title: "Mock test draft",
      body: "Test post. #existing",
      metadata: { hashtags: ["#existing", "#extra"] },
      status: "pending",
      is_mock: true,
    })
    .select("id")
    .single();
  expect(error).toBeNull();
  await signInWithPassword(page, t.email);
  const path = `/${t.org.slug}/review?status=all&d=${d!.id}`;
  await page.goto(path);
  await expect(page.getByRole("heading", { name: "Mock publishing schedule" })).toBeVisible();
  await expect(page.getByRole("form", { name: "Mock publishing confirmation" })).toHaveCount(0);
  const media = page.getByRole("region", { name: "Mock media asset" });
  await media
    .getByLabel("PNG or JPEG (up to 512 KB)")
    .setInputFiles("tests/fixtures/hartley-fictional-reminder.png");
  await media.getByLabel("Alt text").fill("Fictional Hartley reminder");
  await media.getByRole("checkbox").check();
  await media.getByRole("button", { name: "Attach or replace image" }).click();
  await expect(media.getByAltText("Fictional Hartley reminder")).toBeVisible();

  await media.getByLabel("I reviewed this exact draft, image and alt text.").check();
  await media.getByRole("button", { name: "Approve reviewed image & draft" }).click();
  await expect
    .poll(
      async () => (await svc.from("drafts").select("status").eq("id", d!.id).single()).data?.status,
    )
    .toBe("approved");
  await page.goto(path);
  const form = page.getByRole("form", { name: "Mock publishing confirmation" });
  await expect(form).toBeVisible();
  await expect(form.getByLabel("Exact text for simulated delivery")).toContainText("#extra");
  await expect(form.getByAltText("Fictional Hartley reminder")).toBeVisible();
  const submit = form.getByRole("button", { name: "Approve & schedule mock delivery" });
  await expect(submit).toBeDisabled();
  const when = new Date(Date.now() + 86_400_000).toISOString().slice(0, 16);
  await form.getByLabel("Schedule time (UTC)").fill(when);
  await expect(form.getByText(/^Delivery time:/)).toBeVisible();
  await expect(submit).toBeDisabled();
  await form.getByRole("checkbox").check();
  await submit.click();
  const calendar = page.getByRole("region", { name: "Mock publishing schedule" });
  await expect(calendar.getByText("Queued (mock)", { exact: true })).toBeVisible();
  const { data: j, error: jobErr } = await svc
    .from("mock_publish_jobs")
    .select("id,status,scheduled_for,receipt")
    .eq("draft_id", d!.id)
    .single();
  expect(jobErr).toBeNull();
  expect(j).toMatchObject({ status: "queued", receipt: null });
  expect(new Date(j!.scheduled_for).toISOString()).toBe(when + ":00.000Z");
  await expectNoHorizontalOverflow(page);
  await calendar.getByRole("button", { name: "Cancel mock delivery" }).click();
  await expect(calendar.getByText("Cancelled", { exact: true })).toBeVisible();
  await expect
    .poll(
      async () =>
        (await svc.from("mock_publish_jobs").select("status").eq("id", j!.id).single()).data
          ?.status,
    )
    .toBe("cancelled");
  expect(
    (await svc.from("drafts").select("status,posted_at").eq("id", d!.id).single()).data,
  ).toEqual({ status: "approved", posted_at: null });
});
