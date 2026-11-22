import { expect, test } from "@playwright/test";

// The local stack, like a project that hasn't set Google up, has the provider off.
test("with Google sign-in off, nobody is sent to Supabase's raw error page", async ({ page }) => {
  for (const path of ["/sign-in", "/sign-up"]) {
    await page.goto(path);
    await expect(page.getByRole("button", { name: "Continue with Google" })).toHaveCount(0);
    await expect(page.getByLabel("Email", { exact: true })).toBeVisible();
  }
  await page.goto("/sign-up?error=google_unavailable");
  await expect(page.getByText("Google sign-in isn't available yet")).toBeVisible();
});

test("cancelling on Google's screen explains what happened", async ({ page }) => {
  await page.goto("/auth/callback?error=access_denied&error_description=user+cancelled");
  await expect(page).toHaveURL(/\/sign-in\?error=google_cancelled/);
  await expect(page.getByText("Google sign-in was cancelled")).toBeVisible();
});
