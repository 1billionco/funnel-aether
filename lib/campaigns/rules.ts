import { z } from "zod";

import { can, limit, type PlanSubject } from "../credits/plans";

export const audienceSchema = z.object({
  bands: z
    .array(z.enum(["hot", "warm", "cold"]))
    .max(3)
    .default([]),
  statuses: z
    .array(z.enum(["new", "contacted", "qualified", "customer", "lost"]))
    .max(5)
    .default([]),
  sources: z
    .array(z.enum(["form", "manual", "import"]))
    .max(3)
    .default([]),
  formId: z.string().uuid().nullable().default(null),
});
export type Audience = z.infer<typeof audienceSchema>;

export function readAudience(value: unknown): Audience {
  const parsed = audienceSchema.safeParse(value ?? {});
  return parsed.success ? parsed.data : audienceSchema.parse({});
}

/** Plain-English description of who a campaign is for. */
export function describeAudience(a: Audience) {
  const parts: string[] = [];
  if (a.bands.length) parts.push(`${a.bands.join(" or ")} leads`);
  if (a.statuses.length) parts.push(`marked ${a.statuses.join(" or ")}`);
  if (a.sources.length)
    parts.push(
      `who came ${a.sources
        .map((s) =>
          s === "form" ? "through a form" : s === "manual" ? "from your team" : "from an import",
        )
        .join(" or ")}`,
    );
  if (a.formId) parts.push("from one form");
  return parts.length ? `People ${parts.join(", ")}` : "Everyone in your leads";
}

/** Minimal lead shape for eligibility checks. */
export interface EligibilityLead {
  email: string | null;
  email_marketing_consent: boolean;
  unsubscribed_at: string | null;
  email_bounced_at: string | null;
  complained_at: string | null;
}

/** Only people who agreed to marketing emails and haven't opted out or bounced (PECR, §8). */
export function canEmail(l: EligibilityLead) {
  return (
    !!l.email &&
    l.email_marketing_consent &&
    !l.unsubscribed_at &&
    !l.email_bounced_at &&
    !l.complained_at
  );
}

export interface ActivationInput {
  org: PlanSubject & { business_address: string | null; email_paused_at: string | null };
  steps: { draftStatus: string; draftType: string; hasSubject: boolean }[];
  eligibleCount: number;
  otherActiveCampaigns: number;
  globalSendingPaused: boolean;
}

/**
 * Everything that must be true before a campaign can go live. Each blocker is
 * a sentence the owner can act on. An empty list means it can be activated.
 */
export function activationBlockers(i: ActivationInput): string[] {
  const out: string[] = [];
  if (!can(i.org, "email_campaigns")) out.push("Email campaigns aren't included in your plan.");
  if (!i.steps.length) out.push("Add at least one email.");
  const stepLimit = limit(i.org, "steps_per_sequence");
  if (i.steps.length > stepLimit)
    out.push(
      `Your plan allows ${stepLimit} emails per campaign. Remove ${i.steps.length - stepLimit}.`,
    );
  const unapproved = i.steps.filter((s) => s.draftStatus !== "approved").length;
  if (unapproved)
    out.push(
      unapproved === 1
        ? "One email still needs your approval in Review."
        : `${unapproved} emails still need your approval in Review.`,
    );
  if (i.steps.some((s) => s.draftType !== "email" && s.draftType !== "campaign_step"))
    out.push("Every step must be an email draft.");
  if (i.steps.some((s) => !s.hasSubject)) out.push("Every email needs a subject line.");
  if (!i.org.business_address?.trim())
    out.push("Add your business address in Settings. The law requires it in marketing emails.");
  if (i.eligibleCount === 0)
    out.push("Nobody in this audience has agreed to marketing emails yet.");
  const active = limit(i.org, "active_sequences");
  if (i.otherActiveCampaigns >= active)
    out.push(
      `Your plan allows ${active} active campaign${active === 1 ? "" : "s"} at a time. Pause or finish one first.`,
    );
  if (i.org.email_paused_at) out.push("Sending is paused for your business. See the note above.");
  if (i.globalSendingPaused) out.push("Email sending is paused for maintenance. Try again later.");
  return out;
}

/** Delay presets shown in the builder (hours). */
export const DELAY_OPTIONS = [
  { hours: 0, label: "Straight away" },
  { hours: 24, label: "1 day later" },
  { hours: 48, label: "2 days later" },
  { hours: 72, label: "3 days later" },
  { hours: 168, label: "1 week later" },
  { hours: 336, label: "2 weeks later" },
] as const;
