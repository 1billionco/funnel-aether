import { maybeFirstValue } from "../analytics/first-value";
import { track } from "../analytics/events";
import { limit, type PlanSubject } from "../credits/plans";
import type { ServiceSupabase } from "../db/service";
import type { Database, Json } from "../db/types";
import { withOrg } from "../db/with-org";
import { scoreLead, type LeadScore, type LeadSource } from "./scoring";

export interface CaptureInput {
  org: PlanSubject & { id: string };
  source: LeadSource;
  formId?: string | null;
  name?: string | null;
  email?: string | null;
  phone?: string | null;
  company?: string | null;
  message?: string | null;
  whatsappOptIn?: boolean;
  emailConsent?: boolean;
  /** The exact sentence they agreed to (required when emailConsent is true). */
  consentText?: string | null;
  ipHash?: string | null;
  utm?: Record<string, string>;
  actorId?: string | null;
}

export type CaptureResult =
  | { ok: true; leadId: string; created: boolean }
  | { ok: false; reason: "contact_limit" | "error"; message?: string };

/**
 * The one way leads get into the database (form, manual add, import). The SQL
 * function enforces the plan's contact limit atomically and merges by email.
 */
export async function captureLead(
  db: ServiceSupabase,
  input: CaptureInput,
): Promise<CaptureResult> {
  if (input.emailConsent && !input.consentText) throw new Error("consent text is required");
  // SQL nulls are valid for every optional argument; the generated types don't say so.
  const args = {
    p_org: input.org.id,
    p_contact_limit: limit(input.org, "contacts"),
    p_source: input.source,
    p_form: input.formId ?? null,
    p_name: input.name ?? null,
    p_email: input.email ?? null,
    p_phone: input.phone ?? null,
    p_company: input.company ?? null,
    p_message: input.message ?? null,
    p_whatsapp_opt_in: input.whatsappOptIn ?? false,
    p_email_consent: input.emailConsent ?? false,
    p_consent_text: input.consentText ?? null,
    p_ip_hash: input.ipHash ?? null,
    p_utm: (input.utm ?? {}) as Json,
    p_actor: input.actorId ?? null,
  } as unknown as CaptureArgs;
  const { data, error } = await db.rpc("capture_lead", args);
  if (error || !data) return { ok: false, reason: "error", message: error?.message };
  const result = data as { ok: boolean; created?: boolean; lead_id?: string; reason?: string };
  if (!result.ok) {
    await track(
      { name: "contact_limit_reached", orgId: input.org.id, props: { source: input.source } },
      db,
    );
    return { ok: false, reason: "contact_limit" };
  }
  await rescoreLead(db, input.org.id, result.lead_id!);
  if (result.created) {
    await track(
      {
        name: "lead_captured",
        orgId: input.org.id,
        userId: input.actorId ?? null,
        props: {
          source: input.source,
          form_id: input.formId ?? null,
          consent: !!input.emailConsent,
        },
      },
      db,
    );
    await maybeFirstValue(db, input.org.id);
  }
  return { ok: true, leadId: result.lead_id!, created: !!result.created };
}

/** Recomputes one lead's score from its row and timeline (after capture or engagement). */
export async function rescoreLead(db: ServiceSupabase, orgId: string, leadId: string) {
  const [result] = await rescoreLeads(db, orgId, [leadId]);
  return result ?? null;
}

type LeadRow = Database["public"]["Tables"]["leads"]["Row"];
type CaptureArgs = Database["public"]["Functions"]["capture_lead"]["Args"];

/** Batch rescoring: two reads and one write per 500 leads. */
export async function rescoreLeads(
  db: ServiceSupabase,
  orgId: string,
  leadIds: string[],
  now = new Date(),
) {
  const scoped = withOrg(db, orgId);
  const out: (LeadScore & { id: string })[] = [];
  for (let i = 0; i < leadIds.length; i += 500) {
    const ids = leadIds.slice(i, i + 500);
    const [{ data: leads }, { data: events }] = await Promise.all([
      scoped.select("leads", "*").in("id", ids),
      scoped.select("lead_events", "lead_id, type, payload").in("lead_id", ids),
    ]);
    const byLead = new Map<string, { type: string; payload: Record<string, unknown> }[]>();
    for (const e of (events ?? []) as {
      lead_id: string;
      type: string;
      payload: Record<string, unknown>;
    }[]) {
      byLead.set(e.lead_id, [...(byLead.get(e.lead_id) ?? []), e]);
    }
    const scores = ((leads ?? []) as LeadRow[]).map((lead) => {
      const list = byLead.get(lead.id) ?? [];
      const count = (type: string) => list.filter((e) => e.type === type).length;
      const result = scoreLead(
        {
          source: lead.source,
          email: lead.email,
          phone: lead.phone,
          company: lead.company,
          message: lead.message,
          emailConsent: lead.email_marketing_consent && !lead.unsubscribed_at,
          whatsappOptIn: lead.whatsapp_opt_in,
          engagement: {
            clicks: count("clicked"),
            opens: count("email_opened"),
            replies: count("replied"),
            resubmissions: list.filter((e) => e.payload?.resubmission === true).length,
          },
          lastActivityAt: new Date(lead.last_activity_at),
        },
        now,
      );
      return { id: lead.id, ...result };
    });
    if (scores.length) {
      await db.rpc("set_lead_scores", {
        p_org: orgId,
        p_scores: scores.map((s) => ({
          id: s.id,
          score: s.score,
          band: s.band,
          reasons: s.reasons,
        })) as unknown as Json,
      });
    }
    out.push(...scores);
  }
  return out;
}
