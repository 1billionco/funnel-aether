import { describe, expect, it } from "vitest";

import {
  activationBlockers,
  canEmail,
  describeAudience,
  readAudience,
} from "@/lib/campaigns/rules";
import { bounceRateTooHigh } from "@/lib/email/events";
import { fromAddress } from "@/lib/email/provider";
import { greetingName, renderCampaignEmail } from "@/lib/email/render";
import { signStandardWebhook, verifyStandardWebhook } from "@/lib/email/webhooks";
import { parseEnv } from "@/lib/env";

const base = {
  body: "Hi {first_name},\n\nSee https://example.com/offer?a=1&b=2 for details.\nOr reply.\n\nThanks",
  subject: "Hello {first_name}",
  preheader: "A quick note",
  firstName: "Ada Lovelace",
  businessName: "Hartley & Co.",
  businessAddress: "1 High St, Canterbury",
  unsubscribeUrl: "https://app.test/u/tok",
  oneClickUrl: "https://app.test/api/public/unsubscribe/tok",
  clickUrl: (i: number) => `https://app.test/r/send/${i}`,
};

describe("campaign email rendering", () => {
  it("fills names, tracks links and adds the legal footer", () => {
    const r = renderCampaignEmail(base);
    expect(r.subject).toBe("Hello Ada");
    expect(r.links).toEqual(["https://example.com/offer?a=1&b=2"]);
    expect(r.html).toContain('href="https://app.test/r/send/0"');
    expect(r.html).toContain("Hi Ada,");
    expect(r.html).toContain("Hartley &amp; Co. · 1 High St, Canterbury");
    expect(r.html).toContain('href="https://app.test/u/tok"');
    expect(r.text).toContain("Unsubscribe: https://app.test/u/tok");
    expect(r.headers["List-Unsubscribe"]).toBe("<https://app.test/api/public/unsubscribe/tok>");
    expect(r.headers["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
    expect(r.html).not.toContain("Drafted with AI");
  });

  it("escapes everything from the draft and the lead", () => {
    const r = renderCampaignEmail({
      ...base,
      body: "<script>alert(1)</script> {first_name}",
      firstName: '<img src=x onerror="1">',
    });
    expect(r.html).not.toContain("<script>");
    expect(r.html).not.toContain("<img");
    expect(r.html).toContain("&lt;script&gt;");
  });

  it("falls back to a friendly greeting and strips header injection from the subject", () => {
    expect(greetingName(null)).toBe("there");
    expect(
      renderCampaignEmail({ ...base, firstName: "", subject: "Hi {first_name}\r\nBcc: x" }).subject,
    ).toBe("Hi there Bcc: x");
  });

  it("adds the optional AI footer", () => {
    expect(renderCampaignEmail({ ...base, aiFooter: true }).html).toContain(
      "Drafted with AI, reviewed by a human.",
    );
  });

  it("reuses the index for repeated links and ignores trailing punctuation", () => {
    const r = renderCampaignEmail({
      ...base,
      body: "Go to https://a.test/x. Again https://a.test/x, and https://b.test.",
    });
    expect(r.links).toEqual(["https://a.test/x", "https://b.test"]);
  });

  it("puts the business name in the From display name, safely", () => {
    expect(fromAddress('Bad "Name" <x>', parseEnv({ EMAIL_FROM_DOMAIN: "mail.example.com" }))).toBe(
      '"Bad Name x" <hello@mail.example.com>',
    );
  });
});

describe("webhook signatures (Standard Webhooks)", () => {
  const secret = `whsec_${Buffer.from("super-secret-key-32-bytes-long!!").toString("base64")}`;
  const body = JSON.stringify({ type: "email.bounced", data: { email_id: "abc" } });
  const now = 1_800_000_000_000;
  const ts = Math.floor(now / 1000);
  const sig = signStandardWebhook(body, "msg_1", ts, secret);

  it("accepts a valid signature", () => {
    expect(
      verifyStandardWebhook(
        body,
        { id: "msg_1", timestamp: String(ts), signature: sig },
        secret,
        now,
      ),
    ).toBe(true);
    expect(
      verifyStandardWebhook(
        body,
        { id: "msg_1", timestamp: String(ts), signature: `v1,bogus ${sig}` },
        secret,
        now,
      ),
    ).toBe(true);
  });

  it("rejects tampering, replays and missing secrets", () => {
    expect(
      verifyStandardWebhook(
        `${body} `,
        { id: "msg_1", timestamp: String(ts), signature: sig },
        secret,
        now,
      ),
    ).toBe(false);
    expect(
      verifyStandardWebhook(
        body,
        { id: "msg_2", timestamp: String(ts), signature: sig },
        secret,
        now,
      ),
    ).toBe(false);
    expect(
      verifyStandardWebhook(
        body,
        { id: "msg_1", timestamp: String(ts), signature: sig },
        secret,
        now + 6 * 60_000,
      ),
    ).toBe(false);
    expect(
      verifyStandardWebhook(
        body,
        { id: "msg_1", timestamp: String(ts), signature: sig },
        undefined,
        now,
      ),
    ).toBe(false);
    expect(
      verifyStandardWebhook(body, { id: null, timestamp: String(ts), signature: sig }, secret, now),
    ).toBe(false);
  });
});

describe("campaign rules", () => {
  const org = {
    plan: "free" as const,
    market: "UK" as const,
    business_address: "1 High St",
    email_paused_at: null,
  };
  const approved = { draftStatus: "approved", draftType: "email", hasSubject: true };
  const ok = {
    org,
    steps: [approved, approved],
    eligibleCount: 3,
    otherActiveCampaigns: 0,
    globalSendingPaused: false,
  };

  it("a complete campaign can start", () => {
    expect(activationBlockers(ok)).toEqual([]);
  });

  it("every email must be approved", () => {
    expect(
      activationBlockers({ ...ok, steps: [approved, { ...approved, draftStatus: "pending" }] }),
    ).toContain("One email still needs your approval in Review.");
  });

  it("enforces plan limits, the address, consent and pauses", () => {
    const b = activationBlockers({
      org: { ...org, business_address: " ", email_paused_at: "2026-10-01" },
      steps: [approved, approved, approved],
      eligibleCount: 0,
      otherActiveCampaigns: 1,
      globalSendingPaused: true,
    });
    expect(b.join(" ")).toMatch(/allows 2 emails per campaign/);
    expect(b.join(" ")).toMatch(/business address/);
    expect(b.join(" ")).toMatch(/agreed to marketing emails/);
    expect(b.join(" ")).toMatch(/1 active campaign/);
    expect(b.join(" ")).toMatch(/Sending is paused for your business/);
    expect(b.join(" ")).toMatch(/maintenance/);
  });

  it("Growth allows more steps and campaigns", () => {
    expect(
      activationBlockers({
        ...ok,
        org: { ...org, plan: "growth" },
        steps: [approved, approved, approved],
        otherActiveCampaigns: 3,
      }),
    ).toEqual([]);
  });

  it("only emails people who agreed and haven't opted out or bounced", () => {
    const l = {
      email: "a@b.co",
      email_marketing_consent: true,
      unsubscribed_at: null,
      email_bounced_at: null,
      complained_at: null,
    };
    expect(canEmail(l)).toBe(true);
    expect(canEmail({ ...l, email_marketing_consent: false })).toBe(false);
    expect(canEmail({ ...l, unsubscribed_at: "x" })).toBe(false);
    expect(canEmail({ ...l, email_bounced_at: "x" })).toBe(false);
    expect(canEmail({ ...l, complained_at: "x" })).toBe(false);
    expect(canEmail({ ...l, email: null })).toBe(false);
  });

  it("describes audiences in plain English", () => {
    expect(describeAudience(readAudience({}))).toBe("Everyone in your leads");
    expect(describeAudience(readAudience({ bands: ["hot", "warm"], sources: ["form"] }))).toBe(
      "People hot or warm leads, who came through a form",
    );
  });

  it("pauses an org above a 5% bounce rate once there's enough to judge", () => {
    expect(bounceRateTooHigh(10, 5)).toBe(false);
    expect(bounceRateTooHigh(100, 5)).toBe(false);
    expect(bounceRateTooHigh(100, 6)).toBe(true);
  });
});
