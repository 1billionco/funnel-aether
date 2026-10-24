import { expect, test } from "@playwright/test";

import {
  expectNoHorizontalOverflow,
  onboardedTenant,
  serviceClient,
  signInWithPassword,
} from "./fixtures";

test("owner creates a form; a visitor submits it; the lead is scored with consent stored", async ({
  page,
  browser,
}) => {
  const t = await onboardedTenant("leadform", "NG");
  await signInWithPassword(page, t.email);

  await page.goto(`/${t.org.slug}/leads?tab=forms`);
  await page.getByRole("link", { name: /Create your first form/ }).click();
  await expect(page.getByLabel("Heading")).toHaveValue(/Get in touch with/);
  await page.getByRole("button", { name: "Create form" }).click();
  await expect(page.getByText("Your form is live.")).toBeVisible({ timeout: 15_000 });
  const link = await page.getByLabel("Link", { exact: true }).inputValue();
  expect(link).toMatch(/\/f\/[a-z0-9-]+$/);
  // NG businesses start in Lite mode, so the QR preview is hidden but the download stays.
  const png = page.getByRole("link", { name: /PNG/ });
  const qr = await page.request.get((await png.getAttribute("href"))!);
  expect(qr.headers()["content-type"]).toContain("image/png");
  expect(qr.headers()["content-disposition"]).toContain("attachment");

  // A visitor on their phone, with a campaign tag in the link.
  const visitor = await browser.newContext({
    viewport: { width: 360, height: 760 },
    isMobile: true,
    hasTouch: true,
  });
  const v = await visitor.newPage();
  await v.goto(`${link}?utm_source=instagram&utm_campaign=weekend`);
  await expectNoHorizontalOverflow(v);
  await expect(v.getByRole("checkbox", { name: /can email me/ })).not.toBeChecked();
  await v.getByLabel("Your name").fill("Amaka Obi");
  await v.getByLabel("Email", { exact: true }).fill("amaka@example.com");
  await v.getByLabel("Phone or WhatsApp number").fill("0803 123 4567");
  await v.getByLabel(/How can we help/).fill("I want to buy a fridge and a TV for my new flat");
  await v.getByRole("checkbox", { name: /can email me/ }).check();
  await v.getByRole("button", { name: "Send" }).click();
  await expect(v.getByRole("heading", { name: "Thank you" })).toBeVisible();
  await visitor.close();

  const svc = serviceClient();
  const { data: lead } = await svc
    .from("leads")
    .select("*")
    .eq("org_id", t.org.id)
    .eq("email", "amaka@example.com")
    .single();
  expect(lead?.source).toBe("form");
  expect(lead?.email_marketing_consent).toBe(true);
  expect(lead?.consent_text).toMatch(/can email me about offers/);
  expect(lead?.consent_at).not.toBeNull();
  expect(lead?.utm).toMatchObject({ utm_source: "instagram", utm_campaign: "weekend" });
  expect(lead?.score_band).toBe("hot");

  await page.goto(`/${t.org.slug}/leads`);
  await page.getByRole("link", { name: "Amaka Obi" }).filter({ visible: true }).first().click();
  await expect(page.getByRole("heading", { name: "Amaka Obi" })).toBeVisible();
  await expect(page.getByText(/Agreed to marketing emails/)).toBeVisible();
  await expect(page.getByRole("link", { name: "WhatsApp" })).toHaveAttribute(
    "href",
    /^https:\/\/wa\.me\/2348031234567/,
  );
  await expect(page.getByText("Filled in your form").first()).toBeVisible();

  // Status change and a note land on the timeline.
  await page.getByLabel("Status").selectOption("contacted");
  await page.getByLabel("Add a note").fill("Sent prices on WhatsApp");
  await page.getByRole("button", { name: "Save note" }).click();
  await expect(page.getByText("Sent prices on WhatsApp")).toBeVisible();
  await expect(page.getByText("Status changed to Contacted")).toBeVisible();

  // The list shows the status (desktop table or mobile card).
  await page.goto(`/${t.org.slug}/leads`);
  await expect(
    page
      .getByText(/Contacted/)
      .filter({ visible: true })
      .first(),
  ).toBeVisible();

  // Today shows the hot lead.
  await page.goto(`/${t.org.slug}/today`);
  await expect(page.getByRole("link", { name: /Amaka Obi/ })).toBeVisible();
});

test("the contact limit stops new sign-ups politely", async ({ page }) => {
  const t = await onboardedTenant("leadfull", "UK");
  const svc = serviceClient();
  const { data: form } = await svc
    .from("forms")
    .insert({
      org_id: t.org.id,
      brand_id: t.brand.id,
      slug: `full-${Date.now()}`,
      title: "Full form",
      consent_text: "Yes, you can email me about offers.",
    })
    .select()
    .single();
  // Free plan: 100 contacts.
  await svc.from("leads").insert(
    Array.from({ length: 100 }, (_, i) => ({
      org_id: t.org.id,
      source: "manual" as const,
      email: `filler${i}@example.com`,
    })),
  );

  await page.goto(`/f/${form!.slug}`);
  await page.getByLabel("Your name").fill("One Too Many");
  await page.getByLabel("Email", { exact: true }).fill("late@example.com");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByText(/can't take new enquiries/)).toBeVisible();
  const { count } = await svc
    .from("leads")
    .select("id", { count: "exact", head: true })
    .eq("org_id", t.org.id);
  expect(count).toBe(100);

  await signInWithPassword(page, t.email);
  await page.goto(`/${t.org.slug}/leads`);
  await expect(page.getByRole("alert").filter({ hasText: "Your list is full" })).toBeVisible();
});

test("honeypot submissions are ignored", async ({ page }) => {
  const t = await onboardedTenant("leadbot", "UK");
  const svc = serviceClient();
  const { data: form } = await svc
    .from("forms")
    .insert({
      org_id: t.org.id,
      brand_id: t.brand.id,
      slug: `bot-${Date.now()}`,
      title: "Bot test",
      consent_text: "Yes, you can email me about offers.",
    })
    .select()
    .single();
  await page.goto(`/f/${form!.slug}`);
  await page.getByLabel("Your name").fill("Spam Bot");
  await page.getByLabel("Email", { exact: true }).fill("bot@example.com");
  await page.locator('input[name="website"]').fill("http://spam.example");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByRole("heading", { name: "Thank you" })).toBeVisible();
  const { count } = await svc
    .from("leads")
    .select("id", { count: "exact", head: true })
    .eq("org_id", t.org.id);
  expect(count).toBe(0);
});

test("import a CSV, then export with consent columns", async ({ page }) => {
  const t = await onboardedTenant("leadcsv", "UK");
  await signInWithPassword(page, t.email);
  await page.goto(`/${t.org.slug}/leads`);
  await page.getByRole("button", { name: "Import CSV" }).click();
  await page.getByLabel("CSV file (up to 5 MB)").setInputFiles({
    name: "contacts.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      "Name,Email,Phone\nGrace Hopper,grace@example.com,07700 900111\n=cmd,evil@example.com,\n",
    ),
  });
  await page.getByRole("button", { name: "Import", exact: true }).click();
  await expect(page.getByText(/Added 2/)).toBeVisible({ timeout: 20_000 });
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("link", { name: "Grace Hopper" }).filter({ visible: true }).first(),
  ).toBeVisible();

  const res = await page.request.get(`/api/leads/export?org=${t.org.slug}`);
  expect(res.status()).toBe(200);
  const csv = await res.text();
  expect(csv).toContain("email_marketing_consent");
  expect(csv).toContain("grace@example.com");
  // Formula injection is neutralised.
  expect(csv).toContain("'=cmd");
  expect(csv).not.toMatch(/(^|,)=cmd/m);
});
