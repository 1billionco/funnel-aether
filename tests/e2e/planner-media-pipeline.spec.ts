import { expect, test } from "@playwright/test";
import {
  onboardedTenant,
  serviceClient,
  signInWithPassword,
  expectNoHorizontalOverflow,
} from "./fixtures";
import { localSupabaseEnv } from "../support/local-env";

const base = process.env.E2E_BASE_URL;
test.skip(
  process.env.AETHER_MOCK_PUBLISHING !== "1" ||
    !base ||
    !/^http:\/\/(127\.0\.0\.1|localhost):\d+\/?$/.test(base) ||
    ["ANTHROPIC_API_KEY", "GEMINI_API_KEY", "VOYAGE_API_KEY"].some((key) =>
      process.env[key]?.trim(),
    ),
  "Requires the isolated local strategy and publishing experiment.",
);

test("planned LinkedIn draft, private visual, explicit approval and exact mock queue snapshot", async ({
  page,
}) => {
  const url = new URL(localSupabaseEnv().url);
  if (
    url.protocol !== "http:" ||
    !["127.0.0.1", "localhost"].includes(url.hostname) ||
    url.port !== "54321"
  )
    throw new Error("Disposable local database required.");
  const t = await onboardedTenant("planner-media-pipeline");
  const svc = serviceClient();
  expect(
    (await svc.from("organizations").update({ plan: "growth" }).eq("id", t.org.id)).error,
  ).toBeNull();
  await signInWithPassword(page, t.email);
  await page.goto(`/${t.org.slug}/plan`);
  await page.getByLabel("Specific objective").fill("Encourage enquiries about bookkeeping");
  await page.getByRole("button", { name: "Build seven-day plan" }).click();
  await expect(page.getByTestId("plan-day")).toHaveCount(7);
  await page.getByRole("button", { name: "Prepare draft" }).first().click();
  const studio = page.getByRole("region", { name: "Prepare selected draft" });
  await expect(studio.getByRole("checkbox", { name: "LinkedIn" })).toBeChecked();
  await studio.getByRole("button", { name: "Generate" }).click();
  await expect(studio.getByRole("link", { name: "Open in Review" })).toBeVisible({
    timeout: 20_000,
  });
  await studio.getByRole("link", { name: "Open in Review" }).click();
  const draft = await svc
    .from("drafts")
    .select("id,status,posted_at,channel")
    .eq("org_id", t.org.id)
    .single();
  expect(draft.error).toBeNull();
  expect(draft.data).toMatchObject({ status: "pending", posted_at: null, channel: "linkedin" });
  await page.goto(`/${t.org.slug}/review?status=all&d=${draft.data!.id}`);
  const media = page.getByRole("region", { name: "Mock media asset" });
  const png = await (
    await import("sharp")
  )
    .default({ create: { width: 40, height: 30, channels: 3, background: "#193B55" } })
    .png()
    .toBuffer();
  await media
    .getByLabel("PNG or JPEG (up to 512 KB)")
    .setInputFiles({ name: "mock-graphic.png", mimeType: "image/png", buffer: png });
  await media.getByLabel("Alt text").fill("Fictional bookkeeping graphic");
  await media.getByLabel("I have permission to use this image.").check();
  await media.getByRole("button", { name: "Attach or replace image" }).click();
  await expect(media.getByAltText("Fictional bookkeeping graphic")).toBeVisible();
  await media.getByLabel("I reviewed this exact draft, image and alt text.").check();
  await media.getByRole("button", { name: "Approve reviewed image & draft" }).click();
  const form = page.getByRole("form", { name: "Mock publishing confirmation" });
  await expect(form).toBeVisible();
  await expect(form.getByAltText("Fictional bookkeeping graphic")).toBeVisible();
  const when = new Date(Date.now() + 86_400_000).toISOString().slice(0, 16);
  await form.getByLabel("Schedule time (UTC)").fill(when);
  await expect(form.getByText(/^Delivery time:/)).toBeVisible();
  await form.getByRole("checkbox").check();
  await form.getByRole("button", { name: "Approve & schedule mock delivery" }).click();
  const cal = page.getByRole("region", { name: "Mock publishing schedule" });
  await expect(cal.getByText("Queued (mock)", { exact: true })).toBeVisible();
  const current = await svc
    .from("drafts")
    .select("title,body,metadata,posted_at")
    .eq("id", draft.data!.id)
    .single();
  const job = await svc
    .from("mock_publish_jobs")
    .select("snapshot,status,receipt")
    .eq("draft_id", draft.data!.id)
    .single();
  expect(current.error).toBeNull();
  expect(job.error).toBeNull();
  expect(current.data!.posted_at).toBeNull();
  expect(job.data).toMatchObject({
    status: "queued",
    receipt: null,
    snapshot: {
      title: current.data!.title,
      body: current.data!.body,
      metadata: current.data!.metadata,
    },
  });
  await expectNoHorizontalOverflow(page);
  await cal.getByRole("button", { name: "Cancel mock delivery" }).click();
  await expect(cal.getByText("Cancelled", { exact: true })).toBeVisible();
});
