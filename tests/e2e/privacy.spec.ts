import { expect, test } from "@playwright/test";

import {
  createUser,
  onboardedTenant,
  serviceClient,
  signInWithPassword,
  TEST_PASSWORD,
} from "./fixtures";

test("the owner downloads everything as a zip; teammates can't", async ({ page }) => {
  const t = await onboardedTenant("exportowner", "UK");
  const email = `export-lead-${Date.now()}@example.com`;
  await serviceClient()
    .from("leads")
    .insert({ org_id: t.org.id, source: "manual", name: "Ada Export", email });
  await signInWithPassword(page, t.email);
  await page.goto(`/${t.org.slug}/settings`);
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download all data" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(new RegExp(`^funnel-aether-${t.org.slug}-.*\\.zip$`));
  const bytes = (await (await file.createReadStream()).toArray()).map((c) => Buffer.from(c));
  const zip = Buffer.concat(bytes);
  expect(zip.subarray(0, 2).toString()).toBe("PK");
  const text = zip.toString("utf8");
  for (const name of ["data.json", "leads.csv", "README.txt", email]) expect(text).toContain(name);

  const editor = await createUser("exporteditor");
  await serviceClient()
    .from("memberships")
    .insert({ org_id: t.org.id, user_id: editor.id, role: "editor" });
  await page.context().clearCookies();
  await signInWithPassword(page, editor.email, TEST_PASSWORD);
  expect((await page.request.get(`/api/org/export?org=${t.org.slug}`)).status()).toBe(403);
  await page.goto(`/${t.org.slug}/settings`);
  await expect(page.getByText(/Only the account owner can download/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Download all data" })).toHaveCount(0);
});

test("the owner deletes the business after typing its name", async ({ page }) => {
  const t = await onboardedTenant("deleteowner", "NG");
  await signInWithPassword(page, t.email);
  await page.goto(`/${t.org.slug}/settings`);
  await page.getByRole("button", { name: "Delete this business" }).click();
  const confirm = page.getByRole("button", { name: "Delete business" });
  await expect(confirm).toBeDisabled();
  await page.getByLabel(/to confirm/).fill(t.org.name);
  await confirm.click();
  await expect(page).toHaveURL(/\/onboarding$/);
  await page.goto(`/${t.org.slug}/today`);
  await expect(page.getByRole("heading", { name: "We couldn't find that page" })).toBeVisible();
  const { data } = await serviceClient()
    .from("organizations")
    .select("deleted_at")
    .eq("id", t.org.id)
    .single();
  expect(data?.deleted_at).toBeTruthy();
});
