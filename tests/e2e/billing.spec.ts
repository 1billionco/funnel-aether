import { createHmac } from "node:crypto";

import { expect, test } from "@playwright/test";

import {
  createUser,
  expectNoHorizontalOverflow,
  onboardedTenant,
  serviceClient,
  signInWithPassword,
  TEST_PASSWORD,
} from "./fixtures";

/** Stripe's signature format: t=<unix>,v1=<hex HMAC-SHA256 of "t.body">. */
function signStripePayload(body: string, secret: string) {
  const t = Math.floor(Date.now() / 1000);
  return `t=${t},v1=${createHmac("sha256", secret).update(`${t}.${body}`).digest("hex")}`;
}

async function plan(orgId: string) {
  const { data } = await serviceClient()
    .from("organizations")
    .select("plan, credit_balance_milli, market_locked")
    .eq("id", orgId)
    .single();
  return data!;
}

test("UK owner upgrades, gets a failed-payment warning, then cancels back to Free", async ({
  page,
}) => {
  const t = await onboardedTenant("billupgrade", "UK");
  await signInWithPassword(page, t.email);
  await page.goto(`/${t.org.slug}/billing`);
  await expect(page.getByRole("heading", { name: "Plan & credits" })).toBeVisible();
  await expect(page.getByText(/Test payments \(local only\)/)).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await expect(page.getByText("£29")).toBeVisible();

  await page.getByRole("button", { name: "Choose Growth" }).click();
  await expect(page.getByRole("heading", { name: "Test checkout" })).toBeVisible();
  await expect(page.getByText("Growth plan, monthly")).toBeVisible();
  await page.getByRole("button", { name: "Pay (test)" }).click();

  await expect(page.getByText("Payment received: you're on Growth now.")).toBeVisible();
  expect(await plan(t.org.id)).toMatchObject({
    plan: "growth",
    credit_balance_milli: 250_000,
    market_locked: true,
  });
  await expect(page.getByText(/^Renews on/)).toBeVisible();
  const { data: ev } = await serviceClient()
    .from("events")
    .select("name")
    .eq("org_id", t.org.id)
    .in("name", ["upgrade_clicked", "checkout_started", "subscription_started"]);
  expect(new Set(ev?.map((e) => e.name))).toEqual(
    new Set(["upgrade_clicked", "checkout_started", "subscription_started"]),
  );

  // The provider reports a failed renewal: features stay on, the owner is asked to act.
  await page.getByRole("button", { name: "Manage billing" }).click();
  await page.getByRole("button", { name: "Simulate a failed renewal" }).click();
  await expect(page.getByText(/Your last payment didn't go through/)).toBeVisible();
  expect((await plan(t.org.id)).plan).toBe("growth");

  await page.getByRole("button", { name: "Update card" }).click();
  await page.getByRole("button", { name: "Cancel my plan" }).click();
  await expect(page.getByText("Your free credits refresh on", { exact: false })).toBeVisible();
  expect((await plan(t.org.id)).plan).toBe("free");
});

test("declining at checkout changes nothing", async ({ page }) => {
  const t = await onboardedTenant("billdecline", "NG");
  await signInWithPassword(page, t.email);
  await page.goto(`/${t.org.slug}/billing`);
  await expect(page.getByText("₦15,000")).toBeVisible();
  await page.getByRole("button", { name: "Choose Advanced" }).click();
  await page.getByRole("button", { name: "Decline (test)" }).click();
  await expect(page.getByText("Checkout cancelled. Nothing was charged.")).toBeVisible();
  expect((await plan(t.org.id)).plan).toBe("free");
});

test("only the owner can pay", async ({ page }) => {
  const t = await onboardedTenant("billowner", "UK");
  const editor = await createUser("billeditor");
  await serviceClient()
    .from("memberships")
    .insert({ org_id: t.org.id, user_id: editor.id, role: "editor" });
  await signInWithPassword(page, editor.email, TEST_PASSWORD);
  await page.goto(`/${t.org.slug}/billing`);
  await expect(page.getByText("Ask the account owner to upgrade.").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Choose Growth" })).toHaveCount(0);
  // And the test checkout page isn't there for them (a streamed page, so a not-found screen
  // rather than a 404 status; the actions behind it refuse non-owners on the server).
  await page.goto(`/${t.org.slug}/billing/test-checkout?manage=1`);
  await expect(page.getByRole("heading", { name: "We couldn't find that page" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Cancel my plan" })).toHaveCount(0);
});

test("the Stripe webhook rejects unsigned events and applies signed ones", async ({ request }) => {
  const t = await onboardedTenant("billwebhook", "UK");
  const svc = serviceClient();
  const { data: checkout } = await svc
    .from("billing_checkouts")
    .insert({
      org_id: t.org.id,
      provider: "stripe",
      kind: "subscription",
      plan: "advanced",
      amount_minor: 7900,
      currency: "GBP",
    })
    .select("id")
    .single();
  const body = JSON.stringify({
    id: `evt_e2e_${Date.now()}`,
    type: "checkout.session.completed",
    data: {
      object: {
        mode: "subscription",
        payment_status: "paid",
        client_reference_id: checkout!.id,
        metadata: { org_id: t.org.id, checkout_id: checkout!.id, plan: "advanced" },
        customer: `cus_e2e_${Date.now()}`,
        subscription: `sub_e2e_${Date.now()}`,
        customer_details: { address: { country: "GB" } },
      },
    },
  });

  const unsigned = await request.post("/api/webhooks/stripe", {
    data: body,
    headers: { "content-type": "application/json", "stripe-signature": "t=1,v1=bad" },
  });
  expect(unsigned.status()).toBe(400);
  expect((await plan(t.org.id)).plan).toBe("free");

  const signed = await request.post("/api/webhooks/stripe", {
    data: body,
    headers: {
      "content-type": "application/json",
      "stripe-signature": signStripePayload(body, "whsec_e2e_local_only"),
    },
  });
  expect(signed.status()).toBe(200);
  expect(await signed.json()).toMatchObject({ status: "processed" });
  expect((await plan(t.org.id)).plan).toBe("advanced");

  // Stripe retries: the same event is recognised and ignored.
  const again = await request.post("/api/webhooks/stripe", {
    data: body,
    headers: {
      "content-type": "application/json",
      "stripe-signature": signStripePayload(body, "whsec_e2e_local_only"),
    },
  });
  expect(await again.json()).toMatchObject({ status: "duplicate" });
});
