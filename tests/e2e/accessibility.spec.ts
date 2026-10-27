import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

import { onboardedTenant, serviceClient, signInWithPassword } from "./fixtures";

/** WCAG 2.1 A/AA with axe (spec §12 M8), in both themes, on desktop and at 360px. */
async function violations(page: Page) {
  const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
  return r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`);
}

for (const theme of ["light", "dark"] as const) {
  test(`public pages have no WCAG A/AA violations (${theme})`, async ({ page }) => {
    await page.addInitScript((t) => localStorage.setItem("fa-theme", t), theme);
    const t = await onboardedTenant(`a11ypub${theme}`, "NG");
    const { data: form } = await serviceClient()
      .from("forms")
      .insert({
        org_id: t.org.id,
        brand_id: t.brand.id,
        title: "Get a quote",
        consent_text: "Yes, you can email me about offers and news.",
        slug: `a11y-${theme}-${Date.now()}`,
      })
      .select("slug")
      .single();
    for (const path of [
      "/",
      "/pricing",
      "/waitlist",
      "/privacy",
      "/terms",
      "/sign-in",
      `/f/${form!.slug}`,
    ]) {
      await page.goto(path, { waitUntil: "networkidle" });
      expect(await violations(page), path).toEqual([]);
    }
  });

  test(`app pages have no WCAG A/AA violations (${theme})`, async ({ page }) => {
    await page.addInitScript((t) => localStorage.setItem("fa-theme", t), theme);
    const t = await onboardedTenant(`a11yapp${theme}`, "UK");
    await signInWithPassword(page, t.email);
    for (const p of [
      "today",
      "review",
      "create",
      "brand",
      "leads",
      "campaigns",
      "analytics",
      "billing",
      "settings",
    ]) {
      await page.goto(`/${t.org.slug}/${p}`, { waitUntil: "networkidle" });
      expect(await violations(page), p).toEqual([]);
    }
  });
}
