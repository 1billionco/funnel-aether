import { track } from "../analytics/events";
import { maybeFirstValue } from "../analytics/first-value";
import { limit, type PlanId, type Market } from "../credits/plans";
import type { ServiceSupabase } from "../db/service";
import type { Json } from "../db/types";
import { rescoreLeads } from "./capture";
import { parseLeadCsv } from "./csv";

import { IMPORTS_BUCKET } from "../storage/buckets";

export { IMPORTS_BUCKET };

export interface ImportJobPayload {
  path: string;
  actorId: string;
  /** The owner confirmed everyone on the list agreed to marketing emails. */
  emailConsent: boolean;
  consentText: string | null;
}

export interface ImportSummary {
  created: number;
  updated: number;
  limited: number;
  skipped: number;
  errors: string[];
}

/** Background job: reads the uploaded CSV, imports in batches, rescores, deletes the file. */
export async function runLeadImport(
  db: ServiceSupabase,
  orgId: string,
  payload: ImportJobPayload,
): Promise<ImportSummary> {
  if (!payload.path.startsWith(`${orgId}/`)) throw new Error("import file belongs to another org");
  const { data: org } = await db
    .from("organizations")
    .select("id, plan, market")
    .eq("id", orgId)
    .single();
  if (!org) throw new Error("org not found");
  const subject = { plan: org.plan as PlanId, market: org.market as Market };
  const contactLimit = limit(subject, "contacts");

  try {
    const { data: file, error } = await db.storage.from(IMPORTS_BUCKET).download(payload.path);
    if (error || !file) throw new Error("We couldn't read that file. Please upload it again.");
    const parsed = parseLeadCsv(await file.text(), contactLimit);
    if (parsed.errors.length)
      return { created: 0, updated: 0, limited: 0, skipped: parsed.skipped, errors: parsed.errors };

    const summary: ImportSummary = {
      created: 0,
      updated: 0,
      limited: 0,
      skipped: parsed.skipped,
      errors: [],
    };
    const ids: string[] = [];
    for (let i = 0; i < parsed.rows.length; i += 500) {
      const { data, error: importError } = await db.rpc("import_leads", {
        p_org: orgId,
        p_contact_limit: contactLimit,
        p_rows: parsed.rows.slice(i, i + 500) as unknown as Json,
        p_email_consent: payload.emailConsent,
        p_consent_text: (payload.emailConsent ? payload.consentText : null) as string,
        p_actor: payload.actorId,
      });
      if (importError || !data) throw new Error("The import stopped part-way. Please try again.");
      const r = data as { created: number; updated: number; limited: number; lead_ids: string[] };
      summary.created += r.created;
      summary.updated += r.updated;
      summary.limited += r.limited;
      ids.push(...r.lead_ids);
    }
    await rescoreLeads(db, orgId, ids);
    if (summary.created > 0) {
      await track(
        {
          name: "lead_captured",
          orgId,
          userId: payload.actorId,
          props: { source: "import", count: summary.created, consent: payload.emailConsent },
        },
        db,
      );
      await maybeFirstValue(db, orgId);
    }
    if (summary.limited > 0)
      await track({ name: "contact_limit_reached", orgId, props: { source: "import" } }, db);
    return summary;
  } finally {
    // Data minimisation: the uploaded list is deleted whether or not the import worked.
    await db.storage.from(IMPORTS_BUCKET).remove([payload.path]);
  }
}
