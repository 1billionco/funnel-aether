import { randomUUID } from "node:crypto";

import { expect, test } from "@playwright/test";

import { choosePasswordTab, serviceClient } from "./fixtures";

test("a tester who joins with a beta code gets the paid plan free, clearly labelled", async ({
  page,
}) => {
  const code = `DEC-${randomUUID().slice(0, 6).toUpperCase()}`;
  const until = new Date(Date.now() + 45 * 86_400_000);
  await serviceClient()
    .from("beta_invites")
    .insert({ code, max_uses: 3, grants_plan: "growth", grant_until: until.toISOString() });

  await page.goto("/sign-up");
  await choosePasswordTab(page);
  await page.getByLabel("Your name").fill("Ada Tester");
  await page
    .getByLabel("Email", { exact: true })
    .fill(`beta-${randomUUID().slice(0, 8)}@example.test`);
  await page.getByLabel("Password").fill("a-strong-password-1");
  await page.getByLabel(/Invite code/).fill(code);
  await page.getByRole("button", { name: "Create account" }).click();

  await expect(page).toHaveURL(/\/onboarding$/);
  await page.getByText("Nigeria", { exact: true }).click();
  await page.getByLabel("Business name").fill("Ada Beta Foods");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page).toHaveURL(/\/setup\//);
  const slug = new URL(page.url()).pathname.split("/")[1]!;
  // Skip the rest of brand setup; this test is about the plan.
  await serviceClient()
    .from("organizations")
    .update({ onboarding_completed_at: new Date().toISOString() })
    .eq("slug", slug);

  await page.goto(`/${slug}/billing`);
  await expect(page.getByText("Free during the beta")).toBeVisible();
  await expect(page.getByText(/You're testing Growth free until/)).toBeVisible();
  await expect(
    page.getByText("250.0", { exact: true }).filter({ visible: true }).first(),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Keep Growth after the beta" })).toBeVisible();
});
