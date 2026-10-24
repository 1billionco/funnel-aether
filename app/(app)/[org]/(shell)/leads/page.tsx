import type { Metadata } from "next";
import Link from "next/link";
import { Download, FileText, MailCheck, MessageCircle, Plus, Users } from "lucide-react";

import { PageHeader } from "@/components/app/coming-soon";
import { BandChip } from "@/components/leads/band-chip";
import { AddLeadDialog, ImportDialog } from "@/components/leads/lead-dialogs";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { StateBlock, Metric } from "@/components/ui/misc";
import { Progress } from "@/components/ui/primitives";
import { canEdit, requireOrg } from "@/lib/auth/session";
import { limit } from "@/lib/credits/plans";
import { relativeTime } from "@/lib/format";
import { SOURCE_LABELS, STATUS_LABELS } from "@/lib/leads/labels";
import { countLeads, listForms, listLeads, type LeadFilters } from "@/lib/leads/queries";
import { isLiteMode } from "@/lib/lite-mode.server";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Leads" };

const BANDS = ["hot", "warm", "cold"] as const;

function one(v: string | string[] | undefined) {
  return Array.isArray(v) ? v[0] : v;
}

export default async function LeadsPage({ params, searchParams }: PageProps<"/[org]/leads">) {
  const { org: slug } = await params;
  const query = await searchParams;
  const { org, db, role } = await requireOrg(slug);
  const tab = one(query.tab) === "forms" ? "forms" : "leads";
  const editable = canEdit(role);
  const lite = await isLiteMode();
  const contactLimit = limit(org, "contacts");
  const total = await countLeads(db, org.id);
  const full = total >= contactLimit;

  return (
    <>
      <PageHeader
        title="Leads"
        description="People who've shown interest, scored so you know who to call first."
        actions={
          editable ? (
            tab === "forms" ? (
              <Button asChild>
                <Link href={`/${slug}/leads/forms/new`}>
                  <Plus /> New form
                </Link>
              </Button>
            ) : (
              <>
                <AddLeadDialog slug={slug} />
                <ImportDialog slug={slug} />
              </>
            )
          ) : null
        }
      />

      <nav aria-label="Leads sections" className="mb-6 flex gap-1 border-b border-line">
        {(["leads", "forms"] as const).map((t) => (
          <Link
            key={t}
            href={t === "leads" ? `/${slug}/leads` : `/${slug}/leads?tab=forms`}
            aria-current={tab === t ? "page" : undefined}
            className={cn(
              "-mb-px border-b-2 px-4 py-3 text-sm",
              tab === t
                ? "border-primary font-medium text-ink"
                : "border-transparent text-muted hover:text-ink",
            )}
          >
            {t === "leads" ? "Leads" : "Forms"}
          </Link>
        ))}
      </nav>

      <div
        className={cn(
          "mb-6 flex flex-col gap-2 rounded-card border p-4 sm:flex-row sm:items-center sm:justify-between",
          full ? "border-amber/40 bg-amber-tint" : "border-line bg-surface",
        )}
        role={full ? "alert" : undefined}
      >
        <div className="flex-1">
          <p className="text-sm">
            <Metric>{total.toLocaleString("en-GB")}</Metric> of{" "}
            <Metric>{contactLimit.toLocaleString("en-GB")}</Metric> contacts on your plan
          </p>
          {full ? (
            <p className="mt-1 text-sm">
              Your list is full, so new people can&apos;t sign up through your forms. Remove old
              leads or upgrade to keep capturing them.
            </p>
          ) : null}
        </div>
        <Progress
          value={Math.min(100, (total / contactLimit) * 100)}
          className="sm:w-48"
          aria-label="Contacts used"
        />
      </div>

      {tab === "forms" ? (
        <FormsTab slug={slug} orgId={org.id} db={db} editable={editable} />
      ) : (
        <LeadsTab
          slug={slug}
          orgId={org.id}
          db={db}
          lite={lite}
          editable={editable}
          filters={{
            q: one(query.q),
            band: BANDS.find((b) => b === one(query.band)),
            status: (Object.keys(STATUS_LABELS) as (keyof typeof STATUS_LABELS)[]).find(
              (s) => s === one(query.status),
            ),
            page: Number(one(query.page) ?? 1) || 1,
            pageSize: lite ? 10 : 25,
          }}
        />
      )}
    </>
  );
}

async function LeadsTab({
  slug,
  orgId,
  db,
  lite,
  editable,
  filters,
}: {
  slug: string;
  orgId: string;
  db: Awaited<ReturnType<typeof requireOrg>>["db"];
  lite: boolean;
  editable: boolean;
  filters: LeadFilters;
}) {
  const { leads, total, page, pageSize } = await listLeads(db, orgId, filters);
  const filtered = !!(filters.q || filters.band || filters.status);
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const qs = (p: number) => {
    const s = new URLSearchParams();
    if (filters.q) s.set("q", filters.q);
    if (filters.band) s.set("band", filters.band);
    if (filters.status) s.set("status", filters.status);
    if (p > 1) s.set("page", String(p));
    return s.toString() ? `?${s}` : "";
  };

  return (
    <div className="flex flex-col gap-4">
      <form className="flex flex-col gap-2 sm:flex-row" role="search" aria-label="Filter leads">
        <label className="sr-only" htmlFor="lead-q">
          Search leads
        </label>
        <input
          id="lead-q"
          name="q"
          defaultValue={filters.q}
          placeholder="Search name, email, phone or company"
          className="h-11 w-full rounded-input border border-line bg-surface px-3 sm:flex-1"
        />
        <label className="sr-only" htmlFor="lead-band">
          Score
        </label>
        <select
          id="lead-band"
          name="band"
          defaultValue={filters.band ?? ""}
          className="h-11 rounded-input border border-line bg-surface px-3"
        >
          <option value="">All scores</option>
          <option value="hot">Hot</option>
          <option value="warm">Warm</option>
          <option value="cold">Cold</option>
        </select>
        <label className="sr-only" htmlFor="lead-status-filter">
          Status
        </label>
        <select
          id="lead-status-filter"
          name="status"
          defaultValue={filters.status ?? ""}
          className="h-11 rounded-input border border-line bg-surface px-3"
        >
          <option value="">Any status</option>
          {Object.entries(STATUS_LABELS).map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
        <Button type="submit" variant="outline">
          Filter
        </Button>
        <Button asChild variant="ghost">
          <a href={`/api/leads/export?org=${slug}`} download>
            <Download /> Export CSV
          </a>
        </Button>
      </form>

      {leads.length === 0 ? (
        filtered ? (
          <StateBlock icon={<Users />} title="No leads match">
            Try a different search or clear the filters.
          </StateBlock>
        ) : (
          <StateBlock
            icon={<Users />}
            title="No leads yet"
            action={
              editable ? (
                <Button asChild>
                  <Link href={`/${slug}/leads/forms/new`}>
                    <FileText /> Create a lead form
                  </Link>
                </Button>
              ) : null
            }
          >
            Share a form link, embed it on your website or print its QR code. People who fill it in
            show up here with a score.
          </StateBlock>
        )
      ) : (
        <>
          {/* Desktop table */}
          <div className="hidden overflow-x-auto rounded-card border border-line bg-surface md:block">
            <table className="w-full text-sm">
              <caption className="sr-only">Your leads</caption>
              <thead className="border-b border-line text-left text-muted">
                <tr>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Name
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Score
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Status
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Source
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Consent
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Last activity
                  </th>
                </tr>
              </thead>
              <tbody>
                {leads.map((l) => (
                  <tr key={l.id} className="border-b border-line last:border-0 hover:bg-paper">
                    <td className="px-4 py-3">
                      <Link href={`/${slug}/leads/${l.id}`} className="font-medium hover:underline">
                        {l.name || l.email || l.phone}
                      </Link>
                      <div className="text-muted">{l.email ?? l.phone}</div>
                    </td>
                    <td className="px-4 py-3">
                      {lite ? (
                        `${l.score_band} · ${l.score}`
                      ) : (
                        <BandChip band={l.score_band} score={l.score} reasons={l.score_reasons} />
                      )}
                    </td>
                    <td className="px-4 py-3">{STATUS_LABELS[l.status]}</td>
                    <td className="px-4 py-3">{SOURCE_LABELS[l.source]}</td>
                    <td className="px-4 py-3">
                      <ConsentIcons
                        email={l.email_marketing_consent && !l.unsubscribed_at}
                        whatsapp={l.whatsapp_opt_in}
                      />
                    </td>
                    <td className="px-4 py-3 text-muted">{relativeTime(l.last_activity_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Mobile cards */}
          <ul className="flex flex-col gap-3 md:hidden">
            {leads.map((l) => (
              <li key={l.id}>
                <Link
                  href={`/${slug}/leads/${l.id}`}
                  className="flex flex-col gap-2 rounded-card border border-line bg-surface p-4"
                >
                  <div className="flex items-start justify-between gap-3">
                    <span className="font-medium">{l.name || l.email || l.phone}</span>
                    <Badge
                      tone={
                        l.score_band === "hot"
                          ? "primary"
                          : l.score_band === "warm"
                            ? "info"
                            : "outline"
                      }
                    >
                      {l.score_band} · {l.score}
                    </Badge>
                  </div>
                  <span className="text-sm text-muted">
                    {STATUS_LABELS[l.status]} · {SOURCE_LABELS[l.source]} ·{" "}
                    {relativeTime(l.last_activity_at)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>

          {pages > 1 ? (
            <nav aria-label="Pages" className="flex items-center justify-between text-sm">
              {page > 1 ? (
                <Link href={`/${slug}/leads${qs(page - 1)}`} className="underline">
                  Previous
                </Link>
              ) : (
                <span />
              )}
              <span className="text-muted">
                Page {page} of {pages} · {total} leads
              </span>
              {page < pages ? (
                <Link href={`/${slug}/leads${qs(page + 1)}`} className="underline">
                  Next
                </Link>
              ) : (
                <span />
              )}
            </nav>
          ) : null}
        </>
      )}
    </div>
  );
}

function ConsentIcons({ email, whatsapp }: { email: boolean; whatsapp: boolean }) {
  return (
    <span className="flex items-center gap-2">
      <MailCheck
        className={cn("size-4", email ? "text-approve-fg" : "text-muted/40")}
        aria-label={email ? "Agreed to marketing emails" : "No email consent"}
        role="img"
      />
      <MessageCircle
        className={cn("size-4", whatsapp ? "text-approve-fg" : "text-muted/40")}
        aria-label={whatsapp ? "Happy to chat on WhatsApp" : "No WhatsApp opt-in"}
        role="img"
      />
    </span>
  );
}

async function FormsTab({
  slug,
  orgId,
  db,
  editable,
}: {
  slug: string;
  orgId: string;
  db: Awaited<ReturnType<typeof requireOrg>>["db"];
  editable: boolean;
}) {
  const forms = await listForms(db, orgId);
  if (!forms.length)
    return (
      <StateBlock
        icon={<FileText />}
        title="No forms yet"
        action={
          editable ? (
            <Button asChild>
              <Link href={`/${slug}/leads/forms/new`}>
                <Plus /> Create your first form
              </Link>
            </Button>
          ) : null
        }
      >
        A form gives you a link to share, a QR code to print and code to embed on your website.
      </StateBlock>
    );
  return (
    <ul className="grid gap-4 sm:grid-cols-2">
      {forms.map((f) => (
        <li key={f.id}>
          <Link
            href={`/${slug}/leads/forms/${f.id}`}
            className="flex h-full flex-col gap-2 rounded-card border border-line bg-surface p-5 hover:border-primary/40"
          >
            <div className="flex items-start justify-between gap-3">
              <span className="font-medium">{f.title}</span>
              <Badge tone={f.is_active ? "approve" : "outline"}>
                {f.is_active ? "Open" : "Closed"}
              </Badge>
            </div>
            <span className="font-mono text-xs text-muted">/f/{f.slug}</span>
            <span className="text-sm text-muted">
              {f.submissions_count} {f.submissions_count === 1 ? "submission" : "submissions"}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
