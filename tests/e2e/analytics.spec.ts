import { expect, test } from "@playwright/test";

import {
  expectNoHorizontalOverflow,
  onboardedTenant,
  serviceClient,
  signInWithPassword,
} from "./fixtures";

async function leads(orgId: string, n: number, utm: Record<string, string>) {
  const stamp = Date.now();
  await serviceClient()
    .from("leads")
    .insert(
      Array.from({ length: n }, (_, i) => ({
        org_id: orgId,
        source: "form" as const,
        name: `Lead ${i}`,
        email: `an${i}-${stamp}@example.com`,
        utm,
      })),
    );
}

test("analytics leads with a plain-English headline; free plans see 7 days", async ({ page }) => {
  const t = await onboardedTenant("analyticsfree", "UK");
  await leads(t.org.id, 2, { utm_source: "instagram" });
  await signInWithPassword(page, t.email);
  await page.goto(`/${t.org.slug}/analytics`);
  await expect(
    page.getByRole("heading", { name: /^In the last 7 days you captured 2 leads/ }),
  ).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await expect(page.getByText("New leads", { exact: true })).toBeVisible();
  await expect(page.getByText("Show as a table")).toBeVisible();
  // Longer history and attribution are upgrades, offered gently.
  await expect(page.getByRole("link", { name: "30 days" })).toHaveCount(0);
  await expect(page.getByText(/part of the Advanced plan/)).toBeVisible();
});

test("advanced plans see where leads came from, over 30 days", async ({ page }) => {
  const t = await onboardedTenant("analyticsadv", "UK");
  await serviceClient().from("organizations").update({ plan: "advanced" }).eq("id", t.org.id);
  await leads(t.org.id, 3, { utm_source: "newsletter" });
  await signInWithPassword(page, t.email);
  await page.goto(`/${t.org.slug}/analytics`);
  await page.getByRole("link", { name: "30 days" }).click();
  await expect(page).toHaveURL(/range=30/);
  await expect(
    page.getByRole("heading", { name: /^In the last 30 days you captured 3 leads/ }),
  ).toBeVisible();
  const row = page.getByRole("row", { name: /newsletter/ });
  await expect(row).toContainText("3");
});

test("founder admin shows the guardrail tiles and funnel", async ({ page }) => {
  const t = await onboardedTenant("founderadmin", "UK");
  await serviceClient().from("profiles").update({ is_founder_admin: true }).eq("user_id", t.id);
  await signInWithPassword(page, t.email);
  await page.goto("/admin");
  await expect(page.getByRole("heading", { name: "Guardrails" })).toBeVisible();
  for (const label of [
    "Time to value (median)",
    "Free → paid",
    "AI support deflection",
    "Free cost per active user / month",
  ])
    await expect(page.getByText(label, { exact: true })).toBeVisible();
  await expect(page.getByText(/Not yet instrumented/)).toBeVisible();
  await expect(page.getByRole("heading", { name: "Activation funnel" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Weekly retention" })).toBeVisible();
});
