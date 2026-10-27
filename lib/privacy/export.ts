import "server-only";

import type { ServerSupabase } from "@/lib/db/server";
import type { ServiceSupabase } from "@/lib/db/service";
import { EXPORT_HEADERS, leadCsvRow, toCsv } from "@/lib/leads/csv";

import { zipFiles } from "./zip";

const PAGE = 1000;
const MAX_ROWS = 50_000;

/**
 * Tenant tables in the export, read as the signed-in owner (RLS), so it can
 * only ever contain this organisation's rows. Embedding vectors are left out:
 * they're derived from your documents and not meaningful outside the product.
 */
const TABLES: { table: string; columns?: string; order?: string }[] = [
  { table: "memberships", columns: "user_id, role, created_at" },
  { table: "brands" },
  { table: "brand_documents" },
  { table: "brand_chunks", columns: "id, document_id, content, token_count, created_at" },
  { table: "drafts" },
  { table: "draft_versions" },
  { table: "approval_events", order: "at" },
  { table: "forms" },
  { table: "leads" },
  { table: "lead_events", order: "at" },
  { table: "campaigns" },
  { table: "campaign_steps" },
  { table: "campaign_enrollments" },
  { table: "sends" },
  { table: "credit_ledger" },
  { table: "subscriptions" },
  { table: "billing_checkouts" },
  { table: "weekly_summaries" },
];

/**
 * Not readable by members (RLS), so fetched on the server, filtered by org:
 * product events, feedback (NPS and messages) and AI usage records.
 */
const SERVER_TABLES: {
  table: "events" | "feedback" | "usage_events";
  columns: string;
  order: string;
}[] = [
  { table: "events", columns: "name, user_id, props, at", order: "at" },
  {
    table: "feedback",
    columns: "user_id, kind, score, text, page, created_at",
    order: "created_at",
  },
  {
    table: "usage_events",
    columns:
      "user_id, feature, provider, model, input_tokens, output_tokens, est_cost_usd, is_mock, at",
    order: "at",
  },
];

/** All rows, paged. Throws on any error: a partial export must never look complete. */
async function all(
  label: string,
  fetchPage: (
    from: number,
    to: number,
  ) => PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>,
  truncated: string[],
) {
  const rows: unknown[] = [];
  for (let from = 0; ; from += PAGE) {
    if (from >= MAX_ROWS) {
      truncated.push(label);
      return rows;
    }
    const { data, error } = await fetchPage(from, from + PAGE - 1);
    if (error) throw new Error(`export ${label}: ${error.message}`);
    rows.push(...(data ?? []));
    if (!data || data.length < PAGE) return rows;
  }
}

/** data.json (everything) + leads.csv, zipped. Spec §7.4 #9: "export all data (JSON+CSV zip)". */
export async function buildOrgExport(
  db: ServerSupabase,
  svc: ServiceSupabase | null,
  org: Record<string, unknown> & { id: string; slug: string },
) {
  const data: Record<string, unknown> = {
    exported_at: new Date().toISOString(),
    format: "Funnel Aether data export v1",
    organization: org,
  };
  const truncated: string[] = [];
  // Independent tables, fetched together (each is a round trip to the database).
  const results = await Promise.all([
    ...TABLES.map((t) =>
      all(
        t.table,
        (from, to) =>
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          (db.from(t.table as never) as any)
            .select(t.columns ?? "*")
            .eq("org_id", org.id)
            .order(t.order ?? "created_at", { ascending: true })
            .range(from, to),
        truncated,
      ),
    ),
    ...SERVER_TABLES.map((t) =>
      svc
        ? all(
            t.table,
            (from, to) =>
              svc
                .from(t.table)
                .select(t.columns)
                .eq("org_id", org.id)
                .order(t.order, { ascending: true })
                .range(from, to),
            truncated,
          )
        : Promise.resolve([]),
    ),
  ]);
  [...TABLES, ...SERVER_TABLES].forEach((t, i) => (data[t.table] = results[i]));
  if (truncated.length)
    data.truncated = `More than ${MAX_ROWS} rows in: ${truncated.join(", ")}. Contact us for a full copy.`;

  const leads = (data.leads as Record<string, unknown>[]).map(leadCsvRow);
  return zipFiles([
    { name: "data.json", content: JSON.stringify(data, null, 2) },
    { name: "leads.csv", content: `﻿${toCsv([...EXPORT_HEADERS], leads)}` },
    {
      name: "README.txt",
      content: [
        `Funnel Aether export for ${String(org.name)} (${org.slug})`,
        `Created ${data.exported_at as string}`,
        "",
        "data.json  Everything we hold for this business, one list per kind of record.",
        "leads.csv  Your leads, ready for a spreadsheet, including consent records.",
        "",
        "Uploaded files you chose to keep are not included; download them from Brand.",
        ...(truncated.length ? ["", String(data.truncated)] : []),
      ].join("\n"),
    },
  ]);
}
