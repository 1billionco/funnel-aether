import { describe, expect, it } from "vitest";

import { parseLeadCsv, safeCell, toCsv } from "@/lib/leads/csv";
import { bandFor, scoreLead, SCORING_WEIGHTS, type ScoringInput } from "@/lib/leads/scoring";
import { readFields, submissionSchema, manualLeadSchema, pickUtm } from "@/lib/leads/validation";
import { toWhatsAppNumber, whatsAppLink } from "@/lib/leads/whatsapp";

const now = new Date("2026-10-26T12:00:00Z");
const base: ScoringInput = {
  source: "form",
  email: "ada@example.com",
  emailConsent: false,
  whatsappOptIn: false,
  lastActivityAt: now,
};

describe("lead scoring", () => {
  it("weights add up to 100", () => {
    expect(Object.values(SCORING_WEIGHTS).reduce((a, b) => a + b, 0)).toBe(100);
  });

  it("bands at 70 and 40", () => {
    expect(bandFor(70)).toBe("hot");
    expect(bandFor(69)).toBe("warm");
    expect(bandFor(40)).toBe("warm");
    expect(bandFor(39)).toBe("cold");
  });

  it("a complete, consenting form lead this week is hot", () => {
    const r = scoreLead(
      {
        ...base,
        phone: "07700 900123",
        message: "I need help with my year-end accounts please",
        emailConsent: true,
        whatsappOptIn: true,
      },
      now,
    );
    expect(r.score).toBe(25 + 22 + 15 + 10);
    expect(r.band).toBe("hot");
    expect(r.reasons[0]?.text).toBe("Filled in your form");
  });

  it("the same lead without a message is warm; with one it's hot", () => {
    const lead = { ...base, phone: "07700 900123", emailConsent: true };
    expect(scoreLead(lead, now).band).toBe("warm");
    expect(scoreLead({ ...lead, message: "Can you help with my VAT return?" }, now).band).toBe(
      "hot",
    );
  });

  it("an old imported email-only lead is cold and says why", () => {
    const r = scoreLead(
      { ...base, source: "import", lastActivityAt: new Date("2026-01-01T00:00:00Z") },
      now,
    );
    expect(r.score).toBe(10 + 8);
    expect(r.band).toBe("cold");
    expect(r.reasons.at(-1)).toEqual({ points: 0, text: "No phone number yet" });
  });

  it("engagement counts, but opens only a little and capped", () => {
    const opens = scoreLead({ ...base, engagement: { opens: 50 } }, now).score;
    const clicks = scoreLead({ ...base, engagement: { clicks: 50 } }, now).score;
    const none = scoreLead(base, now).score;
    expect(opens - none).toBe(2);
    expect(clicks - none).toBe(16);
    expect(
      scoreLead({ ...base, engagement: { clicks: 9, replies: 9, resubmissions: 9, opens: 9 } }, now)
        .score - none,
    ).toBe(SCORING_WEIGHTS.engagement);
  });

  it("recency decays", () => {
    const at = (days: number) =>
      scoreLead({ ...base, lastActivityAt: new Date(now.getTime() - days * 86_400_000) }, now)
        .score;
    expect(at(1) - at(20)).toBe(7);
    expect(at(20) - at(60)).toBe(5);
    expect(at(60) - at(200)).toBe(3);
  });

  it("never returns more than four reasons", () => {
    const r = scoreLead(
      {
        ...base,
        phone: "1",
        company: "x",
        message: "x".repeat(30),
        emailConsent: true,
        engagement: { clicks: 1 },
      },
      now,
    );
    expect(r.reasons.length).toBeLessThanOrEqual(4);
    expect(r.score).toBeLessThanOrEqual(100);
  });
});

describe("WhatsApp links", () => {
  it("adds the country code to local numbers", () => {
    expect(toWhatsAppNumber("07700 900123", "UK")).toBe("447700900123");
    expect(toWhatsAppNumber("0803 123 4567", "NG")).toBe("2348031234567");
    expect(toWhatsAppNumber("+234 803 123 4567", "UK")).toBe("2348031234567");
    expect(toWhatsAppNumber("0044 7700 900123", "NG")).toBe("447700900123");
  });
  it("rejects junk", () => {
    expect(toWhatsAppNumber("123", "UK")).toBeNull();
    expect(toWhatsAppNumber("", "UK")).toBeNull();
  });
  it("builds wa.me links with encoded text", () => {
    expect(whatsAppLink("07700900123", "UK", "Hi & welcome")).toBe(
      "https://wa.me/447700900123?text=Hi%20%26%20welcome",
    );
  });
});

describe("CSV", () => {
  it("neutralises formula injection in exports", () => {
    expect(safeCell('=HYPERLINK("x")')).toBe('\'=HYPERLINK("x")');
    expect(safeCell("+44 7700")).toBe("'+44 7700");
    expect(safeCell("-1")).toBe("'-1");
    expect(safeCell("@sum")).toBe("'@sum");
    expect(safeCell("Ada")).toBe("Ada");
    expect(toCsv(["a"], [["=1+1"]])).toBe("a\r\n'=1+1");
  });

  it("maps common headers and skips rows with no contact", () => {
    const csv =
      "﻿Full Name,E-mail,Mobile,Business\nAda,ada@example.com,07700900123,Lovelace Ltd\nNo Contact,,,\nBob,not-an-email,,\n";
    const r = parseLeadCsv(csv, 100);
    expect(r.mapping).toMatchObject({
      name: "Full Name",
      email: "E-mail",
      phone: "Mobile",
      company: "Business",
    });
    expect(r.rows).toEqual([
      { name: "Ada", email: "ada@example.com", phone: "07700900123", company: "Lovelace Ltd" },
    ]);
    expect(r.skipped).toBe(2);
  });

  it("explains a file with no email or phone column", () => {
    expect(parseLeadCsv("first,last\nA,B\n", 10).errors[0]).toMatch(/email or phone column/);
  });

  it("stops at the row cap", () => {
    const csv = "email\n" + Array.from({ length: 5 }, (_, i) => `p${i}@example.com`).join("\n");
    const r = parseLeadCsv(csv, 3);
    expect(r.rows).toHaveLength(3);
    expect(r.skipped).toBe(2);
  });
});

describe("form validation", () => {
  it("follows the form's field settings", () => {
    const schema = submissionSchema(
      readFields({ email: "required", phone: "off", company: "optional", message: "off" }),
    );
    const bad = schema.safeParse({ name: "Ada", email: "" });
    expect(bad.success).toBe(false);
    const ok = schema.parse({
      name: " Ada ",
      email: "ADA@Example.com",
      phone: "999",
      emailConsent: "on",
    });
    expect(ok).toMatchObject({
      name: "Ada",
      email: "ada@example.com",
      emailConsent: true,
      whatsappOptIn: false,
    });
    expect(ok.phone).toBeUndefined();
  });

  it("consent is unticked unless the box was ticked", () => {
    const schema = submissionSchema(readFields(null));
    expect(schema.parse({ name: "A", email: "a@b.co" }).emailConsent).toBe(false);
  });

  it("validates email and phone formats", () => {
    const schema = submissionSchema(
      readFields({ email: "optional", phone: "optional", company: "off", message: "off" }),
    );
    expect(schema.safeParse({ name: "A", email: "nope" }).success).toBe(false);
    expect(schema.safeParse({ name: "A", phone: "call me" }).success).toBe(false);
    expect(schema.safeParse({ name: "A", phone: "+44 7700 900123" }).success).toBe(true);
  });

  it("refuses forms that ask for neither email nor phone", () => {
    expect(readFields({ email: "off", phone: "off", company: "off", message: "off" }).email).toBe(
      "required",
    );
  });

  it("manual leads need an email or phone", () => {
    expect(manualLeadSchema.safeParse({ name: "A" }).success).toBe(false);
    expect(manualLeadSchema.safeParse({ name: "A", phone: "07700 900123" }).success).toBe(true);
  });

  it("keeps only known UTM keys, trimmed", () => {
    expect(pickUtm({ utm_source: " insta ", foo: "x", ref: "qr" })).toEqual({
      utm_source: "insta",
      ref: "qr",
    });
  });
});
