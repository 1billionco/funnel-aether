/**
 * Transparent heuristic lead scoring (spec §8). The old backend never built
 * this, so the factors come from the spec: source quality, completeness,
 * engagement, recency and consent (DECISIONS D-035). Every score carries the
 * reasons behind it, in plain English, so the owner can see why.
 *
 * Bands: hot ≥ 70, warm 40–69, cold < 40. Calibrated so a form lead from
 * this week who left a way to reach them, said what they need and agreed to
 * marketing is hot; the same lead without a message is warm.
 */
export type LeadSource = "form" | "manual" | "import";
export type ScoreBand = "hot" | "warm" | "cold";

export interface ScoringInput {
  source: LeadSource;
  email?: string | null;
  phone?: string | null;
  company?: string | null;
  message?: string | null;
  emailConsent: boolean;
  whatsappOptIn: boolean;
  /** Counts of engagement events on the lead's timeline. */
  engagement?: { clicks?: number; opens?: number; resubmissions?: number; replies?: number };
  /** Last time the lead did something (submitted, clicked, replied). */
  lastActivityAt: Date;
}

export interface ScoreReason {
  /** Points this factor added (0 when it's a missing-factor hint). */
  points: number;
  text: string;
}

export interface LeadScore {
  score: number;
  band: ScoreBand;
  /** Strongest factors first, then at most one "what would raise it" hint. */
  reasons: ScoreReason[];
}

/** Max points per factor; they add up to 100. */
export const SCORING_WEIGHTS = {
  source: 25,
  completeness: 25,
  engagement: 25,
  recency: 15,
  consent: 10,
} as const;

const SOURCE_POINTS: Record<LeadSource, number> = { form: 25, manual: 15, import: 10 };
const SOURCE_TEXT: Record<LeadSource, string> = {
  form: "Filled in your form",
  manual: "Added by your team",
  import: "Imported from a list",
};

export function bandFor(score: number): ScoreBand {
  if (score >= 70) return "hot";
  if (score >= 40) return "warm";
  return "cold";
}

const DAY = 86_400_000;

export function scoreLead(input: ScoringInput, now = new Date()): LeadScore {
  const parts: ScoreReason[] = [];
  const hints: string[] = [];

  // Source quality: someone who came to you is warmer than a bought list.
  parts.push({ points: SOURCE_POINTS[input.source], text: SOURCE_TEXT[input.source] });

  // Completeness: more ways to reach them, and they told you what they need.
  let complete = 0;
  const filled: string[] = [];
  if (input.email?.trim()) {
    complete += 8;
    filled.push("email");
  } else hints.push("No email address yet");
  if (input.phone?.trim()) {
    complete += 7;
    filled.push("phone");
  } else hints.push("No phone number yet");
  if (input.company?.trim()) complete += 3;
  const wroteMessage = (input.message?.trim().length ?? 0) >= 20;
  if (wroteMessage) complete += 7;
  if (complete > 0)
    parts.push({
      points: complete,
      text: wroteMessage
        ? `Told you what they need${filled.length ? ` and left their ${filled.join(" and ")}` : ""}`
        : `Left their ${filled.length ? filled.join(" and ") : "company name"}`,
    });

  // Engagement with what you've sent them. Opens are indicative only (§8), so they count for little.
  const e = input.engagement ?? {};
  const engagement = Math.min(
    SCORING_WEIGHTS.engagement,
    Math.min(2, e.clicks ?? 0) * 8 +
      Math.min(2, e.replies ?? 0) * 8 +
      Math.min(1, e.resubmissions ?? 0) * 6 +
      Math.min(2, e.opens ?? 0) * 1,
  );
  if (engagement > 0) {
    const bits = [
      e.replies ? "replied" : null,
      e.clicks ? `clicked ${e.clicks === 1 ? "a link" : `${e.clicks} links`}` : null,
      e.resubmissions ? "came back to your form" : null,
      !e.replies && !e.clicks && !e.resubmissions && e.opens ? "opened your emails" : null,
    ].filter(Boolean);
    parts.push({ points: engagement, text: capitalise(bits.join(", ")) });
  }

  // Recency of their last activity.
  const ageDays = Math.max(0, (now.getTime() - input.lastActivityAt.getTime()) / DAY);
  const recency = ageDays <= 7 ? 15 : ageDays <= 30 ? 8 : ageDays <= 90 ? 3 : 0;
  if (recency > 0)
    parts.push({
      points: recency,
      text:
        ageDays <= 7
          ? "Active this week"
          : ageDays <= 30
            ? "Active this month"
            : "Active in the last 3 months",
    });
  else hints.push("No activity for over 3 months");

  // Consent: they said yes to hearing from you.
  const consent = (input.emailConsent ? 8 : 0) + (input.whatsappOptIn ? 2 : 0);
  if (consent > 0)
    parts.push({
      points: consent,
      text:
        input.emailConsent && input.whatsappOptIn
          ? "Happy to hear from you by email and WhatsApp"
          : input.emailConsent
            ? "Agreed to marketing emails"
            : "Happy to chat on WhatsApp",
    });
  else hints.push("Hasn't agreed to marketing yet");

  const score = Math.max(
    0,
    Math.min(
      100,
      parts.reduce((s, p) => s + p.points, 0),
    ),
  );
  const reasons = parts.sort((a, b) => b.points - a.points).slice(0, 3);
  if (hints[0]) reasons.push({ points: 0, text: hints[0] });
  return { score, band: bandFor(score), reasons };
}

function capitalise(s: string) {
  return s ? s[0]!.toUpperCase() + s.slice(1) : s;
}
