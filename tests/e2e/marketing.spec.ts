import { expect, test } from "@playwright/test";

import { expectNoHorizontalOverflow, serviceClient } from "./fixtures";

test("the landing page explains the product and leads to the waitlist", async ({ page }) => {
  await page.goto("/");
  await expect(
    page.getByRole("heading", { level: 1, name: /Your whole marketing funnel in one place/ }),
  ).toBeVisible();
  await expectNoHorizontalOverflow(page);
  for (const phase of ["Attract", "Convert", "Engage", "Analyse", "Optimise"])
    await expect(page.getByRole("heading", { name: phase, exact: true })).toBeVisible();
  await expect(page.getByText("Does it post or send anything on its own?")).toBeVisible();
  await page.getByRole("link", { name: "Join the beta" }).first().click();
  await expect(page).toHaveURL(/\/waitlist$/);
});

test("pricing shows pounds or naira, by choice or by country", async ({ page }) => {
  await page.goto("/pricing");
  await expect(page.getByText("£29")).toBeVisible();
  await page.getByRole("link", { name: "₦ Nigeria" }).click();
  await expect(page.getByText("₦15,000")).toBeVisible();
  await expect(page.getByText("₦25,000")).toBeVisible();
  await expectNoHorizontalOverflow(page);

  await page.setExtraHTTPHeaders({ "x-country": "NG" });
  await page.goto("/pricing");
  await expect(page.getByRole("link", { name: "₦ Nigeria" })).toHaveAttribute(
    "aria-current",
    "page",
  );
});

test("joining the waitlist records consent, and never reveals who's already on it", async ({
  page,
}) => {
  const email = `wl-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;
  await page.goto("/waitlist");
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByRole("button", { name: "Join the waitlist" }).click();
  await expect(page.getByText(/Tick the box so we can email you/)).toBeVisible();

  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Join the waitlist" }).click();
  await expect(page.getByText("Thanks, you're on the list.")).toBeVisible();
  const { data } = await serviceClient()
    .from("waitlist")
    .select("market, consent_text")
    .eq("email", email)
    .single();
  expect(data?.consent_text).toMatch(/^Email me about joining the Funnel Aether beta/);

  // The same email again gets the same answer.
  await page.goto("/waitlist");
  await page.getByLabel("Email", { exact: true }).fill(email.toUpperCase());
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Join the waitlist" }).click();
  await expect(page.getByText("Thanks, you're on the list.")).toBeVisible();
  const { count } = await serviceClient()
    .from("waitlist")
    .select("id", { count: "exact", head: true })
    .ilike("email", email);
  expect(count).toBe(1);
});

test("legal pages are clearly marked as drafts", async ({ page }) => {
  await page.goto("/privacy");
  await expect(page.getByText(/This page is being reviewed by a lawyer/)).toBeVisible();
  await expect(page.locator("#cookies")).toContainText("Analytics cookies");
  await page.goto("/terms");
  await expect(
    page.getByRole("heading", { name: "Data processing terms (for your leads)" }),
  ).toBeVisible();
});

test("search engines and link previews get what they need", async ({ request }) => {
  const robots = await request.get("/robots.txt");
  expect(await robots.text()).toContain("Disallow: /admin");
  const sitemap = await request.get("/sitemap.xml");
  expect(await sitemap.text()).toContain("/pricing");
  const og = await request.get("/opengraph-image", { maxRedirects: 0 });
  expect(og.status()).toBe(200);
  expect(og.headers()["content-type"]).toBe("image/png");
});
