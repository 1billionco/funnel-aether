import { expect, test } from "@playwright/test";

import { choosePasswordTab, onboardedTenant, signInWithPassword, TEST_PASSWORD } from "./fixtures";

/** Holds matching requests for `ms` so the in-between state can be seen. */
async function slowDown(
  page: import("@playwright/test").Page,
  match: (r: import("@playwright/test").Request) => boolean,
  ms = 1500,
) {
  await page.route("**/*", async (route) => {
    if (match(route.request())) await new Promise((r) => setTimeout(r, ms));
    await route.continue();
  });
}

test("a slow page shows the progress bar and a loading screen straight away", async ({ page }) => {
  const t = await onboardedTenant("loadnav", "UK");
  await signInWithPassword(page, t.email);
  await page.goto(`/${t.org.slug}/today`);
  // Let Next prefetch the loading screens first, as it does in real use.
  await page.waitForLoadState("networkidle");
  await slowDown(
    page,
    (r) =>
      r.method() === "GET" &&
      r.url().includes(`/${t.org.slug}/leads`) &&
      !r.headers()["next-router-prefetch"],
  );

  await page
    .getByRole("navigation", { name: "Main" })
    .first()
    .getByRole("link", { name: "Leads" })
    .click();
  // Either the top bar runs or, once the prefetched loading screen is up, the skeleton shows.
  await expect(
    page
      .locator('[data-testid="nav-progress"][data-loading], [role="status"][aria-busy="true"]')
      .first(),
  ).toBeAttached();
  await expect(page.getByRole("heading", { name: "Leads", level: 1 })).toBeVisible({
    timeout: 15_000,
  });
  await expect(page.getByTestId("nav-progress")).not.toHaveAttribute("data-loading", "true");
});

test("a submit button shows it's working and can't be pressed twice", async ({ page }) => {
  const t = await onboardedTenant("loadbtn", "UK");
  await page.goto("/sign-in");
  await choosePasswordTab(page);
  await page.getByLabel("Email").fill(t.email);
  await page.getByLabel("Password").fill(TEST_PASSWORD);
  await slowDown(page, (r) => r.method() === "POST");
  await page.getByRole("button", { name: "Sign in" }).click();
  const busy = page.locator('button[aria-busy="true"]');
  await expect(busy).toHaveText("Please wait…");
  await expect(busy).toBeDisabled();
  await expect(page).toHaveURL(/\/today/, { timeout: 15_000 });
});
