import { defineConfig, devices } from "@playwright/test";

const PORT = Number(process.env.E2E_PORT ?? 3100);
const baseURL = process.env.E2E_BASE_URL ?? `http://127.0.0.1:${PORT}`;

/**
 * E2E runs against mock providers (no external keys). Set E2E_BASE_URL to run
 * the suite against a Netlify preview instead of a local production server.
 */
export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL,
    trace: "retain-on-failure",
    // For machines whose preinstalled Chromium doesn't match this Playwright version.
    ...(process.env.PW_CHROMIUM_PATH
      ? { launchOptions: { executablePath: process.env.PW_CHROMIUM_PATH } }
      : {}),
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] }, testIgnore: /\.global\.spec\.ts$/ },
    // Chinedu's phone: 360px wide is the minimum we support (M1 done-criteria).
    {
      name: "mobile-360",
      use: { ...devices["Galaxy S9+"], viewport: { width: 360, height: 740 } },
      testIgnore: /\.global\.spec\.ts$/,
    },
    // Tests that flip global settings (kill switch) run alone, after the rest.
    {
      name: "global-settings",
      use: { ...devices["Desktop Chrome"] },
      testMatch: /\.global\.spec\.ts$/,
      dependencies: ["desktop", "mobile-360"],
    },
  ],
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : {
        command: `pnpm start --port ${PORT}`,
        // One IP runs every sign-in; production builds ignore this flag.
        // BILLING_MOCK: the local-only test checkout (needs a local database, D-062).
        // The webhook secret lets tests post signed events to the real Stripe endpoint.
        env: {
          RATE_LIMIT_BYPASS: "1",
          BILLING_MOCK: "1",
          STRIPE_WEBHOOK_SECRET: "whsec_e2e_local_only",
        },
        url: baseURL,
        reuseExistingServer: !process.env.CI,
        timeout: 120_000,
      },
});
