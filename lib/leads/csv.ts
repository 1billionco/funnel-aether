import Papa from "papaparse";

/**
 * Spreadsheet apps run cells that start with = + - @ (and tab/CR) as formulas.
 * A lead could type "=HYPERLINK(...)" into a form, so exported cells are
 * neutralised with a leading apostrophe (OWASP CSV injection guidance).
 */
export function safeCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  const s = String(value);
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
}

export function toCsv(headers: string[], rows: unknown[][]): string {
  return Papa.unparse(
    { fields: headers, data: rows.map((r) => r.map(safeCell)) },
    { newline: "\r\n" },
  );
}

export const EXPORT_HEADERS = [
  "name",
  "email",
  "phone",
  "company",
  "status",
  "score",
  "band",
  "source",
  "email_marketing_consent",
  "consent_at",
  "consent_text",
  "whatsapp_opt_in",
  "unsubscribed_at",
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "created_at",
  "message",
  "notes",
] as const;

/** One lead as an export row, in EXPORT_HEADERS order (consent shown as it stands now). */
export function leadCsvRow(l: Record<string, unknown>): unknown[] {
  const utm = (l.utm ?? {}) as Record<string, string>;
  return [
    l.name,
    l.email,
    l.phone,
    l.company,
    l.status,
    l.score,
    l.score_band,
    l.source,
    l.email_marketing_consent && !l.unsubscribed_at ? "yes" : "no",
    l.consent_at,
    l.consent_text,
    l.whatsapp_opt_in ? "yes" : "no",
    l.unsubscribed_at,
    utm.utm_source,
    utm.utm_medium,
    utm.utm_campaign,
    l.created_at,
    l.message,
    l.notes,
  ];
}

export interface ImportRow {
  name?: string;
  email?: string;
  phone?: string;
  company?: string;
  notes?: string;
}

/** Column names people actually use, mapped to our fields. */
const ALIASES: Record<keyof ImportRow, string[]> = {
  name: ["name", "full name", "fullname", "contact", "contact name", "customer", "first name"],
  email: ["email", "email address", "e-mail", "mail"],
  phone: [
    "phone",
    "phone number",
    "mobile",
    "mobile number",
    "telephone",
    "tel",
    "whatsapp",
    "number",
  ],
  company: ["company", "business", "organisation", "organization", "company name"],
  notes: ["notes", "note", "comments", "comment"],
};

function normaliseHeader(h: string) {
  return h.trim().toLowerCase().replace(/[_]+/g, " ").replace(/\s+/g, " ");
}

export interface ParsedImport {
  rows: ImportRow[];
  /** Which of our fields were found, and from which column. */
  mapping: Partial<Record<keyof ImportRow, string>>;
  skipped: number;
  errors: string[];
}

/** Parses CSV text into lead rows. Rows without an email or phone are skipped. */
export function parseLeadCsv(text: string, maxRows: number): ParsedImport {
  const parsed = Papa.parse<Record<string, string>>(text.replace(/^﻿/, ""), {
    header: true,
    skipEmptyLines: "greedy",
  });
  const headers = parsed.meta.fields ?? [];
  const mapping: ParsedImport["mapping"] = {};
  for (const key of Object.keys(ALIASES) as (keyof ImportRow)[]) {
    const match = headers.find((h) => ALIASES[key].includes(normaliseHeader(h)));
    if (match) mapping[key] = match;
  }
  const errors: string[] = [];
  if (!mapping.email && !mapping.phone)
    errors.push(
      "We couldn't find an email or phone column. Add a header row like: name,email,phone",
    );
  const rows: ImportRow[] = [];
  let skipped = 0;
  for (const raw of parsed.data) {
    if (rows.length >= maxRows) {
      skipped++;
      continue;
    }
    const row: ImportRow = {};
    for (const [key, column] of Object.entries(mapping) as [keyof ImportRow, string][]) {
      const v = raw[column]?.trim();
      if (v) row[key] = v.slice(0, key === "notes" ? 4000 : 254);
    }
    if (row.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.email)) delete row.email;
    if (row.phone && !/^[+\d\s()-]{6,32}$/.test(row.phone)) delete row.phone;
    if (!row.email && !row.phone) {
      skipped++;
      continue;
    }
    rows.push(row);
  }
  return { rows, mapping, skipped, errors };
}
