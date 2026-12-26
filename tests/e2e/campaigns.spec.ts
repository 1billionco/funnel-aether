import { expect, test } from "@playwright/test";

import type { ServiceSupabase } from "../../lib/db/service";
import { dispatchDueSends } from "../../lib/email/dispatch";
import { MockEmailProvider, mockOutbox } from "../../lib/email/provider";
import {
  expectNoHorizontalOverflow,
  onboardedTenant,
  serviceClient,
  signInWithPassword,
} from "./fixtures";

const CONSENT = "Yes, Hartley can email me about offers. I can unsubscribe at any time.";

test("a 2-step campaign sends only after both emails are approved, only to people who agreed, and unsubscribe works", async ({
  page,
  baseURL,
}) => {
  const t = await onboardedTenant("campaign", "UK");
  const svc = serviceClient();
  await svc
    .from("organizations")
    .update({ business_address: "1 High St, Canterbury" })
    .eq("id", t.org.id);
  const stamp = Date.now();
  const { data: leads } = await svc
    .from("leads")
    .insert([
      {
        org_id: t.org.id,
        source: "form",
        name: "Yes Person",
        email: `yes-${stamp}@example.com`,
        email_marketing_consent: true,
        consent_text: CONSENT,
        consent_at: new Date().toISOString(),
      },
      {
        org_id: t.org.id,
        source: "form",
        name: "No Consent",
        email: `no-${stamp}@example.com`,
        email_marketing_consent: false,
        consent_text: null,
        consent_at: null,
      },
    ])
    .select("id, email, unsubscribe_token");
  const yes = leads!.find((l) => l.email!.startsWith("yes-"))!;
  // Two AI drafts waiting in Review.
  const { data: drafts } = await svc
    .from("drafts")
    .insert(
      ["Welcome to Hartley", "Three tips for year end"].map((subject) => ({
        org_id: t.org.id,
        brand_id: t.brand.id,
        type: "email" as const,
        channel: "email",
        title: subject,
        body: `Hi {first_name},\n\n${subject}. Read more at https://example.com/tips`,
        metadata: { subject },
        status: "pending" as const,
        is_mock: true,
      })),
    )
    .select("id, title");

  await signInWithPassword(page, t.email);
  await page.goto(`/${t.org.slug}/campaigns`);
  await page.getByRole("link", { name: /Start your first campaign/ }).click();
  await page.getByLabel("Campaign name").fill("Welcome new enquiries");
  await page.getByRole("button", { name: "Create campaign" }).click();
  await expect(page.getByRole("heading", { name: "Welcome new enquiries" })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await expect(page.getByText(/2\s*match;\s*1\s*agreed to marketing emails/)).toBeVisible();

  await page
    .getByLabel("Email draft")
    .selectOption({ label: "Welcome to Hartley (needs approval)" });
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByText("Sent when the campaign starts")).toBeVisible();
  await page
    .getByLabel("Email draft")
    .selectOption({ label: "Three tips for year end (needs approval)" });
  await page.getByLabel("When to send it").selectOption("72");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByLabel("When to send email 2")).toHaveValue("72");

  // Not approved yet: can't start.
  await expect(page.getByText("2 emails still need your approval in Review.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Start campaign" })).toBeDisabled();

  for (const d of drafts!) {
    await page.goto(`/${t.org.slug}/review?d=${d.id}`);
    await page
      .getByRole("button", { name: /^Approve/ })
      .filter({ visible: true })
      .first()
      .click();
    await expect(page.getByText(/^Approved\./).first()).toBeVisible();
  }

  await page.goto(`/${t.org.slug}/campaigns`);
  await page.getByRole("link", { name: /Welcome new enquiries/ }).click();
  await page.getByRole("button", { name: "Start campaign" }).click();
  await expect(page.getByText("Test campaign started. No real emails will be sent.")).toBeVisible();

  // Run the dispatcher (the scheduled function's job) with the mock sender.
  const db = svc as unknown as ServiceSupabase;
  const provider = new MockEmailProvider();
  await expect(async () => {
    await dispatchDueSends(db, { origin: baseURL!, provider });
    // A concurrent dispatcher can create the row before recording delivery.
    // Wait for actual completion, not just the existence of a claimed send.
    const { data: first } = await svc
      .from("sends")
      .select("subject,lead_id,status")
      .eq("org_id", t.org.id);
    expect(first).toEqual([{ subject: "Welcome to Hartley", lead_id: yes.id, status: "sent" }]);
  }).toPass({ timeout: 10_000 });
  // Step 2 becomes due.
  await svc
    .from("campaign_enrollments")
    .update({ next_send_at: new Date(Date.now() - 1000).toISOString() })
    .eq("org_id", t.org.id)
    .eq("status", "active");
  await expect(async () => {
    await dispatchDueSends(db, { origin: baseURL!, provider });
    const { data: completed } = await svc
      .from("sends")
      .select("subject,lead_id,status")
      .eq("org_id", t.org.id)
      .order("created_at");
    expect(completed).toEqual([
      { subject: "Welcome to Hartley", lead_id: yes.id, status: "sent" },
      { subject: "Three tips for year end", lead_id: yes.id, status: "sent" },
    ]);
  }).toPass({ timeout: 10_000 });
  const { data: sends } = await svc
    .from("sends")
    .select("id, subject, lead_id, status")
    .eq("org_id", t.org.id)
    .order("created_at");
  expect(sends!.map((s) => s.subject)).toEqual(["Welcome to Hartley", "Three tips for year end"]);
  expect(sends!.every((s) => s.lead_id === yes.id && s.status === "sent")).toBe(true);

  // Click tracking only follows links that were in the email.
  const click = await page.request.get(`/r/${sends![0]!.id}/0`, { maxRedirects: 0 });
  expect(click.status()).toBe(302);
  expect(click.headers()["location"]).toBe("https://example.com/tips");
  expect((await page.request.get(`/r/${sends![0]!.id}/5`, { maxRedirects: 0 })).status()).toBe(404);

  // The lead's timeline shows the emails and the click.
  await page.goto(`/${t.org.slug}/leads/${yes.id}`);
  await expect(page.getByText("Sent “Welcome to Hartley”")).toBeVisible();
  await expect(page.getByText("Clicked a link in an email")).toBeVisible();

  // Unsubscribe from the footer link, as the recipient.
  const recipient = await page.context().browser()!.newContext();
  const r = await recipient.newPage();
  await r.goto(`${baseURL}/u/${yes.unsubscribe_token}`);
  await r.getByRole("button", { name: "Unsubscribe" }).click();
  await expect(r.getByRole("heading", { name: "You're unsubscribed" })).toBeVisible();
  await recipient.close();
  const { data: after } = await svc
    .from("leads")
    .select("unsubscribed_at")
    .eq("id", yes.id)
    .single();
  expect(after?.unsubscribed_at).not.toBeNull();

  // Mail clients' one-click POST works too (idempotent).
  const header = mockOutbox.find((m) => m.idempotencyKey === sends![0]!.id)?.headers?.[
    "List-Unsubscribe"
  ];
  expect(header).toBe(`<${baseURL}/api/public/unsubscribe/${yes.unsubscribe_token}>`);
  const oneClick = await page.request.post(header!.slice(1, -1), {
    form: { "List-Unsubscribe": "One-Click" },
  });
  expect(oneClick.status()).toBe(200);
});

test("webhooks without a valid signature are refused", async ({ request }) => {
  const res = await request.post("/api/webhooks/resend", {
    data: { type: "email.complained", data: { email_id: "x" } },
    headers: {
      "svix-id": "msg_1",
      "svix-timestamp": String(Math.floor(Date.now() / 1000)),
      "svix-signature": "v1,AAAA",
    },
  });
  expect(res.status()).toBe(401);
});
