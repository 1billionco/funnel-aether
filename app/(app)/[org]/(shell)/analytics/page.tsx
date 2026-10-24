import type { Metadata } from "next";
import Link from "next/link";
import { AlertTriangle, BarChart3, Lightbulb } from "lucide-react";

import { LeadsChart, toDaySeries } from "@/components/analytics/leads-chart";
import { PageHeader } from "@/components/app/coming-soon";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Metric, StateBlock } from "@/components/ui/misc";
import {
  detectAnomalies,
  weeklyHeadline,
  type Anomaly,
  type WeekMetrics,
} from "@/lib/analytics/weekly";
import { requireOrg } from "@/lib/auth/session";
import { can, limit } from "@/lib/credits/plans";
import { isLiteMode } from "@/lib/lite-mode.server";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Analytics" };

const RANGES = [7, 30, 90] as const;
const DAY = 86_400_000;

function change(now: number, before: number) {
  if (!before) return now ? "new" : null;
  const pct = Math.round(((now - before) / before) * 100);
  return pct === 0 ? "same as before" : `${pct > 0 ? "+" : ""}${pct}% vs before`;
}

export default async function AnalyticsPage({
  params,
  searchParams,
}: PageProps<"/[org]/analytics">) {
  const { org: slug } = await params;
  const sp = await searchParams;
  const { org, db } = await requireOrg(slug);
  const lite = await isLiteMode();
  const maxDays = limit(org, "analytics_days");
  const requested = Number(sp.range) || 7;
  const days = RANGES.includes(requested as 7) && requested <= maxDays ? requested : 7;
  const now = new Date();
  const from = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - (days - 1) * DAY,
  );
  const prevFrom = new Date(from.getTime() - days * DAY);

  const [cur, prev, breakdown, bands, { data: summaries }] = await Promise.all([
    db.rpc("org_metrics", { p_org: org.id, p_from: from.toISOString(), p_to: now.toISOString() }),
    db.rpc("org_metrics", {
      p_org: org.id,
      p_from: prevFrom.toISOString(),
      p_to: from.toISOString(),
    }),
    db.rpc("org_lead_breakdown", { p_org: org.id, p_from: from.toISOString() }),
    db
      .from("leads")
      .select("score_band")
      .eq("org_id", org.id)
      .gte("created_at", from.toISOString())
      .limit(10_000),
    db
      .from("weekly_summaries")
      .select("id, week_start, headline, anomalies")
      .eq("org_id", org.id)
      .order("week_start", { ascending: false })
      .limit(8),
  ]);
  const m = (cur.data ?? {}) as unknown as WeekMetrics & { opens: number };
  const p = (prev.data ?? {}) as unknown as WeekMetrics & { opens: number };
  const b = (breakdown.data ?? { daily: [], attribution: [] }) as {
    daily: { day: string; source: "form" | "manual" | "import"; n: number }[];
    attribution: { origin: string; leads: number; customers: number }[];
  };
  const series = toDaySeries(b.daily, from, days);
  const anomalies = detectAnomalies(m, p);
  const period = days === 7 ? "In the last 7 days" : `In the last ${days} days`;
  const bandCounts = { hot: 0, warm: 0, cold: 0 };
  for (const r of bands.data ?? []) bandCounts[r.score_band]++;

  const tiles: { label: string; value: number; before: number; note?: string }[] = [
    { label: "New leads", value: m.leads, before: p.leads },
    { label: "Hot leads", value: m.hotLeads, before: p.hotLeads },
    { label: "Became customers", value: m.customers, before: p.customers },
    { label: "Drafts approved", value: m.approved, before: p.approved },
    { label: "Posts published", value: m.posted, before: p.posted },
    { label: "Emails sent", value: m.emailsSent, before: p.emailsSent },
    { label: "Clicked a link", value: m.clicks, before: p.clicks },
    { label: "Unsubscribed", value: m.unsubscribes, before: p.unsubscribes },
  ];

  return (
    <>
      <PageHeader title="Analytics" description="How your marketing is doing, in plain English." />

      <nav aria-label="Time range" className="mb-6 flex flex-wrap items-center gap-2">
        {RANGES.map((r) => {
          const allowed = r <= maxDays;
          return allowed ? (
            <Link
              key={r}
              href={`/${slug}/analytics${r === 7 ? "" : `?range=${r}`}`}
              aria-current={r === days ? "page" : undefined}
              className={cn(
                "inline-flex h-11 items-center rounded-full border px-4 text-sm",
                r === days
                  ? "border-primary bg-primary-tint text-primary-fg"
                  : "border-line text-muted hover:text-ink",
              )}
            >
              {r} days
            </Link>
          ) : (
            <span
              key={r}
              className="inline-flex h-11 items-center rounded-full border border-dashed border-line px-4 text-sm text-muted"
            >
              {r} days
            </span>
          );
        })}
        {maxDays < 30 ? (
          <Link href={`/${slug}/billing`} className="text-sm text-primary-fg underline">
            See longer history on Growth
          </Link>
        ) : null}
      </nav>

      <section
        className="mb-6 rounded-card border border-line bg-surface p-5"
        aria-labelledby="headline"
      >
        <h2 id="headline" className="font-display text-xl">
          {weeklyHeadline(m, period, days === 7 ? "A quiet week" : "A quiet spell")}
        </h2>
        {m.opens ? (
          <p className="mt-2 text-sm text-muted">
            {m.opens} email {m.opens === 1 ? "open" : "opens"} recorded. Open counts are indicative
            only: some email apps open every message automatically.
          </p>
        ) : null}
      </section>

      {anomalies.length ? <AnomalyList items={anomalies} /> : null}

      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4">
        {tiles.map((t) => (
          <div key={t.label} className="rounded-card border border-line bg-surface p-4">
            <p className="text-sm text-muted">{t.label}</p>
            <p className="mt-1 font-display text-3xl">
              <Metric>{t.value}</Metric>
            </p>
            <p className="mt-1 text-xs text-muted">{change(t.value, t.before) ?? "—"}</p>
          </div>
        ))}
      </div>

      <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
        <div className="flex flex-col gap-6">
          <Card>
            <CardHeader>
              <CardTitle>New leads per day</CardTitle>
              <CardDescription>By how they found you.</CardDescription>
            </CardHeader>
            <CardContent>
              {m.leads === 0 ? (
                <StateBlock icon={<BarChart3 />} title="No new leads in this period">
                  Share your form link or QR code to start capturing them.
                </StateBlock>
              ) : lite ? (
                <SourceBars series={series} />
              ) : (
                <LeadsChart days={series} />
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Where leads came from</CardTitle>
              <CardDescription>
                Each source, the leads it brought and how many became customers.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {!can(org, "attribution") ? (
                <p className="text-sm text-muted">
                  Source-by-source results are part of the Advanced plan.{" "}
                  <Link href={`/${slug}/billing`} className="text-primary-fg underline">
                    See plans
                  </Link>
                </p>
              ) : b.attribution.length === 0 ? (
                <p className="text-sm text-muted">No leads in this period yet.</p>
              ) : (
                <table className="w-full text-left text-sm">
                  <caption className="sr-only">Leads and customers by source</caption>
                  <thead className="text-muted">
                    <tr>
                      <th scope="col" className="py-2 font-medium">
                        Source
                      </th>
                      <th scope="col" className="py-2 text-right font-medium">
                        Leads
                      </th>
                      <th scope="col" className="py-2 text-right font-medium">
                        Customers
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {b.attribution.map((a) => (
                      <tr key={a.origin} className="border-t border-line">
                        <td className="py-2">{a.origin}</td>
                        <td className="py-2 text-right font-mono">{a.leads}</td>
                        <td className="py-2 text-right font-mono">{a.customers}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </CardContent>
          </Card>
        </div>

        <aside className="flex flex-col gap-6">
          <Card>
            <CardHeader>
              <CardTitle>Lead quality</CardTitle>
            </CardHeader>
            <CardContent>
              {can(org, "lead_scoring") ? (
                <BandBars counts={bandCounts} />
              ) : (
                <p className="text-sm text-muted">
                  {bandCounts.hot ? `${bandCounts.hot} of your new leads are hot. ` : ""}A breakdown
                  by score is part of Growth.{" "}
                  <Link href={`/${slug}/billing`} className="text-primary-fg underline">
                    See plans
                  </Link>
                </p>
              )}
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Weekly summaries</CardTitle>
              <CardDescription>Written every Monday morning.</CardDescription>
            </CardHeader>
            <CardContent>
              {summaries?.length ? (
                <ol className="flex flex-col gap-4">
                  {summaries.map((s) => (
                    <li key={s.id} className="text-sm">
                      <p className="text-muted">
                        Week of{" "}
                        {new Intl.DateTimeFormat("en-GB", {
                          day: "numeric",
                          month: "short",
                          timeZone: "UTC",
                        }).format(new Date(`${s.week_start}T00:00:00Z`))}
                      </p>
                      <p>{s.headline}</p>
                      {(s.anomalies as unknown as Anomaly[]).map((a) => (
                        <p key={a.text} className="mt-1 text-amber-ink">
                          {a.text}
                        </p>
                      ))}
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="text-sm text-muted">Your first summary arrives next Monday.</p>
              )}
            </CardContent>
          </Card>
        </aside>
      </div>
    </>
  );
}

function AnomalyList({ items }: { items: Anomaly[] }) {
  return (
    <section
      aria-labelledby="attention"
      className="mb-6 rounded-card border border-amber/40 bg-amber-tint p-5"
    >
      <h2 id="attention" className="flex items-center gap-2 font-medium">
        <AlertTriangle className="size-4" aria-hidden /> Worth a look
      </h2>
      <ul className="mt-3 flex flex-col gap-3">
        {items.map((a) => (
          <li key={a.text} className="text-sm">
            <p>{a.text}</p>
            <p className="mt-0.5 flex items-start gap-1.5 text-amber-ink">
              <Lightbulb className="mt-0.5 size-3.5 shrink-0" aria-hidden /> {a.suggestion}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Lite mode: totals per source as sentences with simple CSS bars (no chart, §7.3). */
function SourceBars({ series }: { series: { form: number; manual: number; import: number }[] }) {
  const totals = {
    Forms: series.reduce((a, d) => a + d.form, 0),
    "Added by you": series.reduce((a, d) => a + d.manual, 0),
    Imported: series.reduce((a, d) => a + d.import, 0),
  };
  const max = Math.max(1, ...Object.values(totals));
  return (
    <ul className="flex flex-col gap-2 text-sm">
      {Object.entries(totals).map(([label, n]) => (
        <li key={label}>
          <span>
            {label}: <Metric>{n}</Metric>
          </span>
          <span
            aria-hidden
            className="mt-1 block h-2 rounded-full bg-primary"
            style={{ width: `${(n / max) * 100}%`, minWidth: n ? 4 : 0 }}
          />
        </li>
      ))}
    </ul>
  );
}

function BandBars({ counts }: { counts: { hot: number; warm: number; cold: number } }) {
  const total = counts.hot + counts.warm + counts.cold;
  if (!total) return <p className="text-sm text-muted">No new leads in this period.</p>;
  return (
    <ul className="flex flex-col gap-3 text-sm">
      {(["hot", "warm", "cold"] as const).map((b) => (
        <li key={b}>
          <span className="flex justify-between">
            <span className="capitalize">{b}</span>
            <span className="font-mono">
              {counts[b]} ({Math.round((counts[b] / total) * 100)}%)
            </span>
          </span>
          <span aria-hidden className="mt-1 block h-2 rounded-full bg-ink/10">
            <span
              className="block h-2 rounded-full bg-primary"
              style={{ width: `${(counts[b] / total) * 100}%` }}
            />
          </span>
        </li>
      ))}
    </ul>
  );
}
