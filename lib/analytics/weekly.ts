/**
 * Plain-language weekly summary and anomaly flags (spec §8 Analyse). Written
 * from the numbers by a template rather than an LLM: it states facts the
 * owner can check, never invents statistics, and costs nothing (D-050).
 */
export interface WeekMetrics {
  leads: number;
  hotLeads: number;
  customers: number;
  approved: number;
  posted: number;
  emailsSent: number;
  clicks: number;
  unsubscribes: number;
  bounces: number;
}

export interface Anomaly {
  metric: keyof WeekMetrics;
  kind: "drop" | "rise" | "warning";
  text: string;
  /** A suggested next step the owner can choose to act on. */
  suggestion: string;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function pctChange(now: number, before: number) {
  return before > 0 ? (now - before) / before : null;
}

/** Flags worth a human's attention. Small numbers are ignored so noise doesn't alarm anyone. */
export function detectAnomalies(now: WeekMetrics, prev: WeekMetrics): Anomaly[] {
  const out: Anomaly[] = [];
  const leadChange = pctChange(now.leads, prev.leads);
  if (prev.leads >= 5 && leadChange !== null && leadChange <= -0.4)
    out.push({
      metric: "leads",
      kind: "drop",
      text: `Leads are down ${Math.round(-leadChange * 100)}% on last week (${now.leads} vs ${prev.leads}).`,
      suggestion: "Share your form link again, or post about your offer this week.",
    });
  if (prev.leads >= 3 && leadChange !== null && leadChange >= 1)
    out.push({
      metric: "leads",
      kind: "rise",
      text: `Leads more than doubled (${now.leads} vs ${prev.leads}). Worth checking what worked.`,
      suggestion: "Look at where they came from in the table below and do more of it.",
    });
  if (now.emailsSent >= 20 && now.bounces / now.emailsSent > 0.03)
    out.push({
      metric: "bounces",
      kind: "warning",
      text: `${plural(now.bounces, "email")} bounced this week (${Math.round((now.bounces / now.emailsSent) * 100)}%).`,
      suggestion: "Remove addresses that bounced; above 5% we pause sending to protect delivery.",
    });
  if (now.emailsSent >= 20 && now.unsubscribes / now.emailsSent > 0.02)
    out.push({
      metric: "unsubscribes",
      kind: "warning",
      text: `${plural(now.unsubscribes, "person", "people")} unsubscribed this week.`,
      suggestion: "Try fewer emails, or a shorter subject line that says what's inside.",
    });
  if (prev.approved >= 3 && now.approved === 0)
    out.push({
      metric: "approved",
      kind: "drop",
      text: "You didn't approve any drafts this week.",
      suggestion: "Ask the AI for two short posts and pick the one you like.",
    });
  return out;
}

/** "This week you captured 7 leads (2 hot), approved 4 drafts and sent 30 emails; 3 people clicked." */
export function weeklyHeadline(m: WeekMetrics, period = "This week", quiet = "A quiet week") {
  const parts = [
    m.leads
      ? `captured ${plural(m.leads, "lead")}${m.hotLeads ? ` (${m.hotLeads} hot)` : ""}`
      : null,
    m.approved ? `approved ${plural(m.approved, "draft")}` : null,
    m.posted ? `posted ${m.posted}` : null,
    m.emailsSent ? `sent ${plural(m.emailsSent, "email")}` : null,
  ].filter(Boolean) as string[];
  if (!parts.length) return `${quiet}: no new leads, approvals or emails.`;
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts[0];
  const clicks =
    m.emailsSent && m.clicks ? `; ${plural(m.clicks, "person", "people")} clicked a link` : "";
  const customers = m.customers
    ? ` ${plural(m.customers, "lead")} became ${m.customers === 1 ? "a customer" : "customers"}.`
    : "";
  return `${period} you ${list}${clicks}.${customers}`;
}
