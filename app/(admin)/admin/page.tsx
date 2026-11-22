import type { Metadata } from "next";

import { PageHeader } from "@/components/app/coming-soon";
import { Wordmark } from "@/components/app/wordmark";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireFounderAdmin } from "@/lib/auth/session";
import { aiStats } from "@/lib/admin/ai-stats";
import { loadUpgradeInterest } from "@/lib/admin/upgrade-interest";
import { loadGuardrails, type Tile } from "@/lib/admin/guardrail-data";
import { billingMode, type BillingMode } from "@/lib/billing/mode";
import { CREDIT_PACKS } from "@/lib/credits/plans";
import { createSupabaseServiceClient } from "@/lib/db/service";
import { parseEnv } from "@/lib/env";

import {
  AiControlsForm,
  ClearFlagButton,
  CreditPackPricesForm,
  RestoreOrgButton,
  CreateInviteForm,
  EmailControlsForm,
  ExchangeRateForm,
  ResumeEmailButton,
  SignupSettingsForm,
} from "./forms";

/** Outside render: reading the clock in a component body is impure. */
function daysAgoIso(days: number) {
  return new Date(Date.now() - days * 86_400_000).toISOString();
}

const MODE_LABEL: Record<BillingMode, string> = {
  live: "LIVE (real money)",
  test: "test mode",
  mock: "local test checkout",
  off: "not set up",
};

export const metadata: Metadata = { title: "Founder admin", robots: { index: false } };

const fmt = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" }) : "—";

export default async function AdminPage() {
  await requireFounderAdmin();
  const db = createSupabaseServiceClient();
  if (!db) return <p className="p-8">Set SUPABASE_SERVICE_ROLE_KEY to use the admin.</p>;

  const [
    { data: settings },
    { data: invites },
    { data: orgs },
    stats,
    { data: pausedOrgs },
    g,
    { data: subs },
    { data: flagged },
    { data: badEvents },
    { data: overdue },
    { data: waitlist, count: waitlistCount },
    interest,
  ] = await Promise.all([
    db.from("app_settings").select("*").eq("id", true).single(),
    db.from("beta_invites").select("*").order("created_at", { ascending: false }).limit(50),
    db
      .from("organizations")
      .select(
        "id, name, slug, market, plan, status, created_at, last_active_at, onboarding_completed_at, deleted_at, purge_after",
      )
      .order("created_at", { ascending: false })
      .limit(100),
    aiStats(db),
    db
      .from("organizations")
      .select("id, name, slug, email_paused_at, email_paused_reason")
      .not("email_paused_at", "is", null)
      .order("email_paused_at", { ascending: false }),
    loadGuardrails(db),
    db
      .from("subscriptions")
      .select("id, provider, plan, status, current_period_end, organizations(name, slug)")
      .order("created_at", { ascending: false })
      .limit(50),
    db
      .from("organizations")
      .select("id, name, market, billing_flag")
      .not("billing_flag", "is", null)
      .limit(50),
    db
      .from("billing_events")
      .select("id, provider, type, error, received_at")
      .not("error", "is", null)
      .not("error", "like", "Ignored:%")
      .gte("received_at", daysAgoIso(30))
      .order("received_at", { ascending: false })
      .limit(20),
    // Paid plans whose renewal hasn't been confirmed: usually a webhook problem.
    db
      .from("subscriptions")
      .select("id, provider, plan, current_period_end, organizations(name)")
      .eq("status", "active")
      .lt("current_period_end", daysAgoIso(3))
      .limit(20),
    db
      .from("waitlist")
      .select("id, email, market, business_name, created_at, invited_at", { count: "exact" })
      .order("created_at", { ascending: false })
      .limit(25),
    loadUpgradeInterest(db),
  ]);
  const env = parseEnv();
  const packPricesNgn = (settings?.credit_pack_prices_ngn ?? {}) as Record<string, number>;
  const spent = stats.spentUsd;

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-6 md:px-8">
      <Wordmark href="/admin" />
      <PageHeader
        title="Founder admin"
        description="Guardrails, funnel and beta controls. Demo businesses are left out of every number."
      />

      <section aria-labelledby="guardrails">
        <h2 id="guardrails" className="mb-3 font-medium">
          Guardrails
        </h2>
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {g.tiles.map((t) => (
            <GuardrailTile key={t.label} tile={t} />
          ))}
        </ul>
        <div className="mt-4">
          <ExchangeRateForm rate={g.gbpPerUsd} />
        </div>
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Activation funnel</CardTitle>
            <CardDescription>
              Businesses reaching each step of the core loop, by market.
            </CardDescription>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-muted">
                <tr>
                  <th scope="col" className="py-2 font-medium">
                    Step
                  </th>
                  {g.funnel.map((f) => (
                    <th key={f.market} scope="col" className="py-2 text-right font-medium">
                      {f.market}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {g.funnel[0]!.steps.map((step, i) => (
                  <tr key={step.label} className="border-t border-line">
                    <td className="py-2">{step.label}</td>
                    {g.funnel.map((f) => {
                      const first = f.steps[0]!.count;
                      const n = f.steps[i]!.count;
                      return (
                        <td key={f.market} className="py-2 text-right font-mono">
                          {n}
                          {i > 0 && first ? (
                            <span className="text-muted"> ({Math.round((n / first) * 100)}%)</span>
                          ) : null}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Weekly retention</CardTitle>
            <CardDescription>Share of each sign-up week active in later weeks.</CardDescription>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            {g.cohorts.length ? (
              <table className="w-full text-left text-sm">
                <thead className="text-muted">
                  <tr>
                    <th scope="col" className="py-2 font-medium">
                      Week of
                    </th>
                    <th scope="col" className="py-2 font-medium">
                      Size
                    </th>
                    {Array.from(
                      { length: Math.max(...g.cohorts.map((c) => c.cells.length)) },
                      (_, i) => (
                        <th key={i} scope="col" className="py-2 text-right font-medium">
                          W{i}
                        </th>
                      ),
                    )}
                  </tr>
                </thead>
                <tbody>
                  {g.cohorts.map((c) => (
                    <tr key={c.weekOf} className="border-t border-line">
                      <td className="py-2">{fmt(c.weekOf)}</td>
                      <td className="py-2 font-mono">{c.size}</td>
                      {c.cells.map((v, i) => (
                        <td key={i} className="py-2 text-right font-mono">
                          {Math.round(v * 100)}%
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="text-sm text-muted">No sign-ups in the last 8 weeks.</p>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Feedback</CardTitle>
          <CardDescription>
            NPS (90 days):{" "}
            {g.nps === null ? "no responses yet" : `${g.nps} from ${g.npsResponses} responses`}.
            Asked in the app at day 7 and day 30.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {g.feedback.length ? (
            <ul className="flex flex-col gap-3 text-sm">
              {g.feedback.map((f) => (
                <li key={f.id} className="border-t border-line pt-3 first:border-0 first:pt-0">
                  <span className="flex flex-wrap gap-2 text-muted">
                    <Badge tone="outline">{f.kind}</Badge>
                    {f.score !== null ? <span className="font-mono">score {f.score}</span> : null}
                    <span>{fmt(f.created_at)}</span>
                    {f.page ? <span className="truncate">{f.page}</span> : null}
                  </span>
                  {f.text ? <p className="mt-1 whitespace-pre-wrap">{f.text}</p> : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted">No feedback yet.</p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>AI spend and kill switch</CardTitle>
          <CardDescription>
            Today: <span className="font-mono">${spent.toFixed(3)}</span> of{" "}
            <span className="font-mono">
              ${Number(settings?.ai_daily_budget_usd ?? 0).toFixed(2)}
            </span>
            {stats.breached ? " · Budget reached: generation paused until tomorrow (UTC)." : ""}
            {settings?.ai_kill_switch ? " · Kill switch is ON." : ""}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <AiControlsForm
            killSwitch={!!settings?.ai_kill_switch}
            budget={Number(settings?.ai_daily_budget_usd ?? 5)}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Email sending</CardTitle>
          <CardDescription>
            Keep the caps below your email provider&apos;s plan limits. A business is paused
            automatically after a spam complaint or a bounce rate over 5%.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-5">
          <EmailControlsForm
            paused={settings?.email_sending_paused ?? false}
            dailyCap={settings?.email_daily_cap ?? 80}
            monthlyCap={settings?.email_monthly_cap ?? 2500}
          />
          {pausedOrgs?.length ? (
            <ul className="flex flex-col gap-3">
              {pausedOrgs.map((o) => (
                <li
                  key={o.id}
                  className="flex flex-col gap-2 rounded-card border border-amber/40 bg-amber-tint p-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <span>
                    <span className="font-medium">{o.name}</span>
                    <span className="block text-sm">{o.email_paused_reason}</span>
                  </span>
                  <ResumeEmailButton orgId={o.id} />
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted">No businesses are paused.</p>
          )}
        </CardContent>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Sign-ups</CardTitle>
            <CardDescription>
              {orgs?.length ?? 0} businesses of {settings?.max_orgs} allowed.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <SignupSettingsForm
              mode={settings?.signup_mode ?? "invite"}
              maxOrgs={settings?.max_orgs ?? 200}
            />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>New invite code</CardTitle>
          </CardHeader>
          <CardContent>
            <CreateInviteForm />
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Invite codes</CardTitle>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-muted">
              <tr>
                <th className="py-2 pr-4 font-normal">Code</th>
                <th className="py-2 pr-4 font-normal">Used</th>
                <th className="py-2 pr-4 font-normal">Country</th>
                <th className="py-2 pr-4 font-normal">Expires</th>
                <th className="py-2 pr-4 font-normal">Free plan</th>
                <th className="py-2 font-normal">Note</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {(invites ?? []).map((i) => (
                <tr key={i.code}>
                  <td className="py-2 pr-4 font-mono">{i.code}</td>
                  <td className="py-2 pr-4 font-mono">
                    {i.used_count}/{i.max_uses}
                  </td>
                  <td className="py-2 pr-4">{i.market ?? "Any"}</td>
                  <td className="py-2 pr-4">{fmt(i.expires_at)}</td>
                  <td className="py-2 pr-4">
                    {i.grants_plan ? (
                      <span className="capitalize">
                        {i.grants_plan} until {fmt(i.grant_until)}
                      </span>
                    ) : (
                      <span className="text-muted">—</span>
                    )}
                  </td>
                  <td className="py-2 text-muted">{i.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Billing</CardTitle>
          <CardDescription>
            Stripe (UK): {MODE_LABEL[billingMode(env, "stripe")]} · Paystack (NG):{" "}
            {MODE_LABEL[billingMode(env, "paystack")]}. Plans change only when a signed webhook
            confirms payment.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-6">
          <div>
            <p className="mb-2 text-sm font-medium">Nigerian credit pack prices</p>
            <CreditPackPricesForm
              packs={CREDIT_PACKS.map((p) => ({ ...p, price: packPricesNgn[p.id] ?? null }))}
            />
          </div>
          <div>
            <p className="mb-1 text-sm font-medium">Upgrade interest (90 days)</p>
            <p className="mb-2 text-xs text-muted">
              Businesses that pressed &ldquo;Choose a plan&rdquo;, even while payments are off or
              they&apos;re on a free beta plan. Willingness to pay, before anyone is charged.
            </p>
            <table className="text-sm">
              <thead className="text-left text-muted">
                <tr>
                  <th className="py-1 pr-6 font-normal">Plan</th>
                  <th className="py-1 pr-6 font-normal">UK</th>
                  <th className="py-1 font-normal">Nigeria</th>
                </tr>
              </thead>
              <tbody>
                {interest.byPlan.map((r) => (
                  <tr key={r.plan}>
                    <td className="py-1 pr-6 capitalize">{r.plan}</td>
                    <td className="py-1 pr-6 font-mono">{r.UK}</td>
                    <td className="py-1 font-mono">{r.NG}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-1 text-xs text-muted">
              {interest.businesses} {interest.businesses === 1 ? "business" : "businesses"},{" "}
              {interest.clicks} {interest.clicks === 1 ? "click" : "clicks"} in total.
            </p>
          </div>
          {flagged?.length ? (
            <div>
              <p className="mb-2 text-sm font-medium">Paid from another country (review)</p>
              <ul className="flex flex-col gap-2 text-sm">
                {flagged.map((o) => (
                  <li key={o.id} className="flex flex-wrap items-center justify-between gap-2">
                    <span>
                      {o.name}: {o.billing_flag}
                    </span>
                    <ClearFlagButton orgId={o.id} />
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {overdue?.length ? (
            <div>
              <p className="mb-2 text-sm font-medium">
                Renewal not confirmed (check the provider&apos;s webhook log)
              </p>
              <ul className="flex flex-col gap-1 text-sm">
                {overdue.map((s) => (
                  <li key={s.id}>
                    {s.organizations?.name} · {s.provider} · {s.plan} · period ended{" "}
                    {fmt(s.current_period_end)}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {badEvents?.length ? (
            <div>
              <p className="mb-2 text-sm font-medium">Payment events that need a look (30 days)</p>
              <ul className="flex flex-col gap-1 text-sm">
                {badEvents.map((e) => (
                  <li key={e.id}>
                    <span className="font-mono text-xs text-muted">
                      {fmt(e.received_at)} · {e.provider} · {e.type}
                    </span>{" "}
                    {e.error}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <div className="overflow-x-auto">
            <p className="mb-2 text-sm font-medium">Subscriptions</p>
            {subs?.length ? (
              <table className="w-full text-sm">
                <thead className="text-left text-muted">
                  <tr>
                    <th className="py-2 pr-4 font-normal">Business</th>
                    <th className="py-2 pr-4 font-normal">Provider</th>
                    <th className="py-2 pr-4 font-normal">Plan</th>
                    <th className="py-2 pr-4 font-normal">Status</th>
                    <th className="py-2 font-normal">Period ends</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {subs.map((s) => (
                    <tr key={s.id}>
                      <td className="py-2 pr-4">{s.organizations?.name}</td>
                      <td className="py-2 pr-4 capitalize">{s.provider}</td>
                      <td className="py-2 pr-4 capitalize">{s.plan}</td>
                      <td className="py-2 pr-4">
                        <Badge
                          tone={
                            s.status === "past_due"
                              ? "pending"
                              : s.status === "active"
                                ? "approve"
                                : "outline"
                          }
                        >
                          {s.status.replace("_", " ")}
                        </Badge>
                      </td>
                      <td className="py-2">{fmt(s.current_period_end)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="text-sm text-muted">No subscriptions yet.</p>
            )}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Waitlist</CardTitle>
          <CardDescription>
            {waitlistCount ?? 0} {waitlistCount === 1 ? "person" : "people"} asked to join. Each
            agreed to be emailed about beta access.
          </CardDescription>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          {waitlist?.length ? (
            <table className="w-full text-sm">
              <thead className="text-left text-muted">
                <tr>
                  <th className="py-2 pr-4 font-normal">Email</th>
                  <th className="py-2 pr-4 font-normal">Country</th>
                  <th className="py-2 pr-4 font-normal">Business</th>
                  <th className="py-2 font-normal">Joined</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {waitlist.map((w) => (
                  <tr key={w.id}>
                    <td className="py-2 pr-4">{w.email}</td>
                    <td className="py-2 pr-4">{w.market ?? "—"}</td>
                    <td className="py-2 pr-4">{w.business_name ?? "—"}</td>
                    <td className="py-2">{fmt(w.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="text-sm text-muted">Nobody yet.</p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Businesses</CardTitle>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-muted">
              <tr>
                <th className="py-2 pr-4 font-normal">Name</th>
                <th className="py-2 pr-4 font-normal">Country</th>
                <th className="py-2 pr-4 font-normal">Plan</th>
                <th className="py-2 pr-4 font-normal">Onboarded</th>
                <th className="py-2 pr-4 font-normal">Joined</th>
                <th className="py-2 font-normal">Last active</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {(orgs ?? []).map((o) => (
                <tr key={o.id}>
                  <td className="py-2 pr-4">
                    {o.name}
                    {o.deleted_at ? (
                      <span className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted">
                        Deleted · erased on {fmt(o.purge_after)}
                        <RestoreOrgButton orgId={o.id} />
                      </span>
                    ) : null}
                  </td>
                  <td className="py-2 pr-4">{o.market}</td>
                  <td className="py-2 pr-4 capitalize">{o.plan}</td>
                  <td className="py-2 pr-4">
                    {o.onboarding_completed_at ? (
                      <Badge tone="approve">Yes</Badge>
                    ) : (
                      <Badge tone="outline">Not yet</Badge>
                    )}
                  </td>
                  <td className="py-2 pr-4">{fmt(o.created_at)}</td>
                  <td className="py-2">{fmt(o.last_active_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>
    </div>
  );
}

const RAG_STYLE = {
  green: { tone: "approve", label: "On track" },
  amber: { tone: "pending", label: "Watch" },
  red: { tone: "danger", label: "Off track" },
  none: { tone: "outline", label: "No data" },
} as const;

function GuardrailTile({ tile }: { tile: Tile }) {
  const s = RAG_STYLE[tile.status];
  return (
    <li className="flex flex-col gap-1 rounded-card border border-line bg-surface p-4">
      <span className="flex items-start justify-between gap-2">
        <span className="text-sm text-muted">{tile.label}</span>
        <Badge tone={s.tone}>{s.label}</Badge>
      </span>
      <span className="font-display text-2xl">{tile.value}</span>
      <span className="text-xs text-muted">Target {tile.target}</span>
      {tile.note ? <span className="text-xs text-muted">{tile.note}</span> : null}
    </li>
  );
}
