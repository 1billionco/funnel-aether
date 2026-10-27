import { expect, test } from "@playwright/test";

import { onboardedTenant, serviceClient, signInWithPassword } from "./fixtures";

// Pack prices are a global setting, so this runs with the other global tests.
test("a Nigerian business buys a credit pack once its price is set", async ({ page }) => {
  const svc = serviceClient();
  const t = await onboardedTenant("billpacks", "NG");
  await svc.from("app_settings").update({ credit_pack_prices_ngn: {} }).eq("id", true);
  try {
    await signInWithPassword(page, t.email);
    await page.goto(`/${t.org.slug}/billing`);
    await expect(page.getByRole("heading", { name: "Credit packs" })).toBeVisible();
    await expect(page.getByText("Coming soon").first()).toBeVisible();
    await expect(page.getByRole("button", { name: /Buy 50 credits/ })).toHaveCount(0);

    await svc
      .from("app_settings")
      .update({ credit_pack_prices_ngn: { "ng-50": 2500 } })
      .eq("id", true);
    await page.reload();
    await expect(page.getByText("₦2,500")).toBeVisible();
    const before = (
      await svc.from("organizations").select("credit_balance_milli").eq("id", t.org.id).single()
    ).data!.credit_balance_milli;
    await page.getByRole("button", { name: "Buy 50 credits" }).click();
    await expect(page.getByText("50 credits", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Pay (test)" }).click();
    await expect(page.getByText("Payment received: 50 credits added.")).toBeVisible();
    await expect(page.getByRole("cell", { name: "Credit pack" })).toBeVisible();
    const after = (
      await svc
        .from("organizations")
        .select("credit_balance_milli, plan")
        .eq("id", t.org.id)
        .single()
    ).data!;
    expect(after.credit_balance_milli - before).toBe(50_000);
    expect(after.plan).toBe("free");
  } finally {
    await svc.from("app_settings").update({ credit_pack_prices_ngn: {} }).eq("id", true);
  }
});

test("UK businesses don't see credit packs", async ({ page }) => {
  const t = await onboardedTenant("billnopacks", "UK");
  await signInWithPassword(page, t.email);
  await page.goto(`/${t.org.slug}/billing`);
  await expect(page.getByRole("heading", { name: "Plans" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Credit packs" })).toHaveCount(0);
});
