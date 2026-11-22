import type { Metadata } from "next";
import { AlertTriangle, Check, CircleCheck, FlaskConical, Info } from "lucide-react";

import { buyPack, manageBilling, upgrade } from "@/app/(app)/[org]/_actions/billing";
import { PageHeader } from "@/components/app/coming-soon";
import { BillingButton } from "@/components/billing/billing-forms";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Metric } from "@/components/ui/misc";
import { isFounderAdmin, requireOrg } from "@/lib/auth/session";
import { LIVE_SUB_STATUSES, packPrices } from "@/lib/billing/checkout";
import {
  billingMode,
  canStartCheckout,
  packMode,
  providerFor,
  type BillingMode,
} from "@/lib/billing/mode";
import { CREDIT_PACKS, PLANS, canBuyPacks, limit, type PlanId } from "@/lib/credits/plans";
import { createSupabaseServiceClient } from "@/lib/db/service";
import { parseEnv } from "@/lib/env";
import { planLines } from "@/lib/credits/plan-lines";
import { formatCredits, formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Plan & credits" };

const LEDGER_LABEL: Record<string, string> = {
  monthly_grant: "Monthly allowance",
  generation: "AI draft",
  pack_purchase: "Credit pack",
  refund: "Refund",
  admin_adjust: "Adjustment",
};

const date = (d: string | null | undefined) =>
  d
    ? new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })
    : "";

export default async function BillingPage({ params, searchParams }: PageProps<"/[org]/billing">) {
  const { org: slug } = await params;
  const sp = await searchParams;
  const { org, db, role, user } = await requireOrg(slug);
  const svc = createSupabaseServiceClient();
  const env = parseEnv();
  const provider = providerFor(org.market);
  const mode = billingMode(env, provider);
  const packs = canBuyPacks(org);
  const checkoutId = typeof sp.checkout === "string" ? sp.checkout : null;
  const periodStart = org.plan_period_start;

  const [{ data: sub }, { data: ledger }, { data: spent }, prices, { data: returned }] =
    await Promise.all([
      db
        .from("subscriptions")
        .select("provider, plan, status, current_period_end, cancel_at")
        .eq("org_id", org.id)
        .in("status", [...LIVE_SUB_STATUSES])
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
      db
        .from("credit_ledger")
        .select("id, delta, reason, note, balance_after, created_at")
        .eq("org_id", org.id)
        .neq("delta", 0)
        .order("created_at", { ascending: false })
        .limit(15),
      db
        .from("credit_ledger")
        .select("delta")
        .eq("org_id", org.id)
        .in("reason", ["generation", "refund"])
        .gte("created_at", periodStart)
        .limit(5000),
      packs && svc ? packPrices(svc) : Promise.resolve({} as Record<string, number>),
      checkoutId && /^[0-9a-f-]{36}$/.test(checkoutId)
        ? db
            .from("billing_checkouts")
            .select("status, kind, plan, credits")
            .eq("id", checkoutId)
            .maybeSingle()
        : Promise.resolve({ data: null }),
    ]);

  const isOwner = role === "owner";
  const betaUntil = activeBetaUntil(org.beta_plan_until);
  const isFounder = await isFounderAdmin(user, db);
  // Monthly credits are spent first, so this is what's left of what you bought.
  const packCredits = Math.min(org.pack_balance_milli, Math.max(0, org.credit_balance_milli));
  const canPay = canStartCheckout(env, mode, isFounder);
  const canBuyPack = canStartCheckout(env, packMode(env), isFounder);
  // Net of settle-ups and refunds: reserve −2.0, settle +1.2 = 0.8 used.
  const usedThisPeriod = Math.max(0, -(spent ?? []).reduce((s, r) => s + r.delta, 0));
  const allowance = limit(org, "monthly_credits_milli");
  const price = PLANS[org.plan].price[org.market];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Plan & credits"
        description="Your plan, your AI credits and how you pay. Only the account owner can change billing."
      />

      <ModeNotice mode={mode} provider={provider} open={canPay} />

      {returned ? (
        returned.status === "paid" ? (
          <p
            role="status"
            className="flex items-center gap-2 rounded-card border border-approve/30 bg-approve/10 p-4 text-sm"
          >
            <CircleCheck className="size-4 text-approve-fg" aria-hidden />
            {returned.kind === "credit_pack"
              ? `Payment received: ${returned.credits} credits added.`
              : `Payment received: you're on ${PLANS[returned.plan as PlanId].name} now.`}
          </p>
        ) : returned.status === "pending" ? (
          <p
            role="status"
            className="flex items-center gap-2 rounded-card border border-line bg-surface p-4 text-sm"
          >
            <Info className="size-4 text-info-fg" aria-hidden />
            Thanks. We&apos;re waiting for the payment provider to confirm. This page updates once
            it does; refresh in a minute.
          </p>
        ) : (
          <p
            role="alert"
            className="rounded-card border border-danger/30 bg-danger/5 p-4 text-sm text-danger-fg"
          >
            That payment didn&apos;t go through, so nothing has changed. You can try again below.
          </p>
        )
      ) : sp.cancelled ? (
        <p
          role="status"
          className="rounded-card border border-line bg-surface p-4 text-sm text-muted"
        >
          Checkout cancelled. Nothing was charged.
        </p>
      ) : null}

      {sub?.status === "past_due" ? (
        <div
          role="alert"
          className="flex flex-col gap-3 rounded-card border border-amber/40 bg-amber-tint p-4 sm:flex-row sm:items-center sm:justify-between"
        >
          <p className="flex items-start gap-2 text-sm">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
            Your last payment didn&apos;t go through. Update your card so your plan keeps working.
            Your features stay on while we retry.
          </p>
          {isOwner ? (
            <BillingButton action={manageBilling.bind(null, slug)}>Update card</BillingButton>
          ) : null}
        </div>
      ) : null}

      <Card>
        <CardHeader>
          <CardDescription>Your plan</CardDescription>
          <CardTitle
            as="h2"
            className="flex flex-wrap items-baseline gap-x-3 gap-y-1 font-display text-2xl font-normal"
          >
            {PLANS[org.plan].name}
            <span className="font-sans text-base text-muted">
              {betaUntil
                ? "Free during the beta"
                : price
                  ? `${formatMoney(price, org.currency)} a month`
                  : "Free"}
            </span>
            {sub?.status === "non_renewing" ? <Badge tone="outline">Cancelled</Badge> : null}
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <p className="text-sm text-muted">
            {betaUntil && !sub
              ? `You're testing ${PLANS[org.plan].name} free until ${date(betaUntil)}. After that you move to the Free plan automatically and keep everything you've made. Nothing is charged.`
              : sub?.status === "non_renewing"
                ? `Ends on ${date(sub.cancel_at ?? sub.current_period_end)}. After that you move to the Free plan; you keep everything you've made.`
                : sub
                  ? `Renews on ${date(sub.current_period_end ?? org.plan_period_end)}.`
                  : `Your free credits refresh on ${date(org.plan_period_end)}.`}
          </p>
          <div className="grid gap-4 sm:grid-cols-3">
            <Stat
              label="Credits left"
              value={formatCredits(org.credit_balance_milli)}
              note={
                packCredits > 0
                  ? `Includes ${formatCredits(packCredits)} from credit packs, which carry over`
                  : undefined
              }
            />
            <Stat label="Monthly allowance" value={formatCredits(allowance)} />
            <Stat label="Used this period" value={formatCredits(usedThisPeriod)} />
          </div>
          {sub && isOwner ? (
            <BillingButton
              action={manageBilling.bind(null, slug)}
              variant="outline"
              className="self-start"
            >
              Manage billing
            </BillingButton>
          ) : null}
          {org.market_locked ? (
            <p className="text-xs text-muted">
              Your market ({org.market === "UK" ? "United Kingdom, £" : "Nigeria, ₦"}) is locked
              because you&apos;ve paid. Contact us if that&apos;s wrong.
            </p>
          ) : null}
        </CardContent>
      </Card>

      <section aria-labelledby="plans-title">
        <h2 id="plans-title" className="mb-3 font-medium">
          Plans
        </h2>
        <ul className="grid gap-4 md:grid-cols-3">
          {(["free", "growth", "advanced"] as const).map((p) => {
            const current = org.plan === p;
            const amount = PLANS[p].price[org.market];
            return (
              <li
                key={p}
                className={cn(
                  "flex flex-col gap-4 rounded-card border bg-surface p-5",
                  current ? "border-primary" : "border-line",
                )}
              >
                <div>
                  <p className="flex items-center justify-between font-medium">
                    {PLANS[p].name}
                    {current ? <Badge tone="primary">Your plan</Badge> : null}
                  </p>
                  <p className="mt-1">
                    <span className="font-display text-3xl">
                      {formatMoney(amount, org.currency)}
                    </span>
                    {amount ? <span className="text-sm text-muted"> a month</span> : null}
                  </p>
                </div>
                <ul className="flex flex-1 flex-col gap-1.5 text-sm">
                  {planLines(p, org.market).map((line) => (
                    <li key={line} className="flex gap-2">
                      <Check className="mt-0.5 size-4 shrink-0 text-primary-fg" aria-hidden />
                      {line}
                    </li>
                  ))}
                </ul>
                {p === "free" || (current && !betaUntil) ? null : !isOwner ? (
                  <p className="text-sm text-muted">Ask the account owner to upgrade.</p>
                ) : sub ? (
                  <p className="text-sm text-muted">
                    {provider === "stripe"
                      ? "Switch plans in Manage billing."
                      : "To switch, cancel in Manage billing, then choose this plan when your current one ends."}
                  </p>
                ) : (
                  <BillingButton
                    action={upgrade.bind(null, slug)}
                    name="plan"
                    value={p}
                    variant={p === "growth" ? "primary" : "outline"}
                  >
                    {current && betaUntil
                      ? `Keep ${PLANS[p].name} after the beta`
                      : `Choose ${PLANS[p].name}`}
                  </BillingButton>
                )}
              </li>
            );
          })}
        </ul>
        <p className="mt-3 text-xs text-muted">
          You can cancel any time; you keep your leads, drafts and brand on the Free plan.{" "}
          {provider === "stripe"
            ? "Card payments are handled securely by Stripe."
            : "Payments are handled securely by Paystack (card, bank transfer or USSD)."}{" "}
          We never see or store your card details.
        </p>
      </section>

      {packs ? (
        <section aria-labelledby="packs-title">
          <h2 id="packs-title" className="font-medium">
            Credit packs
          </h2>
          <p className="mb-3 text-sm text-muted">
            Pay as you go: extra credits that don&apos;t expire at the end of the month.
          </p>
          <ul className="grid gap-4 sm:grid-cols-2">
            {CREDIT_PACKS.map((pack) => {
              const naira = prices[pack.id];
              return (
                <li
                  key={pack.id}
                  className="flex flex-col gap-3 rounded-card border border-line bg-surface p-5"
                >
                  <p className="font-medium">{pack.credits} credits</p>
                  <p className="font-display text-2xl">
                    {naira ? (
                      formatMoney(naira, "NGN")
                    ) : (
                      <span className="text-base text-muted">Coming soon</span>
                    )}
                  </p>
                  {naira && isOwner && canBuyPack ? (
                    <BillingButton
                      action={buyPack.bind(null, slug)}
                      name="pack"
                      value={pack.id}
                      variant="outline"
                    >
                      Buy {pack.credits} credits
                    </BillingButton>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      <section aria-labelledby="ledger-title">
        <h2 id="ledger-title" className="mb-3 font-medium">
          Credit history
        </h2>
        {ledger?.length ? (
          // Focusable so keyboard users can scroll it sideways on a phone.
          <div
            role="region"
            aria-labelledby="ledger-title"
            tabIndex={0}
            className="overflow-x-auto rounded-card border border-line bg-surface"
          >
            <table className="w-full text-sm">
              <thead className="text-left text-muted">
                <tr className="border-b border-line">
                  <th className="px-4 py-2 font-medium">Date</th>
                  <th className="px-4 py-2 font-medium">What</th>
                  <th className="px-4 py-2 text-right font-medium">Credits</th>
                  <th className="px-4 py-2 text-right font-medium">Balance</th>
                </tr>
              </thead>
              <tbody>
                {ledger.map((l) => (
                  <tr key={l.id} className="border-b border-line last:border-0">
                    <td className="px-4 py-2 whitespace-nowrap">{date(l.created_at)}</td>
                    <td className="px-4 py-2">{LEDGER_LABEL[l.reason] ?? l.reason}</td>
                    <td className="px-4 py-2 text-right font-mono">
                      {l.delta > 0 ? "+" : "−"}
                      {formatCredits(Math.abs(l.delta))}
                    </td>
                    <td className="px-4 py-2 text-right font-mono">
                      {formatCredits(l.balance_after)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-sm text-muted">No credit activity yet.</p>
        )}
      </section>
    </div>
  );
}

/** The end of a free beta plan that's still running (outside render: reads the clock). */
function activeBetaUntil(until: string | null) {
  return until && Date.parse(until) > Date.now() ? until : null;
}

function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div>
      <p className="text-sm text-muted">{label}</p>
      <Metric className="text-xl">{value}</Metric>
      {note ? <p className="mt-1 text-xs text-muted">{note}</p> : null}
    </div>
  );
}

function ModeNotice({
  mode,
  provider,
  open,
}: {
  mode: BillingMode;
  provider: "stripe" | "paystack";
  open: boolean;
}) {
  if (mode === "live") return null;
  const text =
    mode === "off" || !open
      ? "Payments aren't switched on yet. You can see the plans, but upgrades open soon."
      : mode === "mock"
        ? "Test payments (local only): checkout is simulated and no money moves."
        : `Test mode: ${provider === "stripe" ? "Stripe" : "Paystack"} test checkout. No real money moves; use the provider's test card.`;
  return (
    <p className="flex items-start gap-2 rounded-card border border-info/30 bg-info/10 p-3 text-sm text-info-fg">
      <FlaskConical className="mt-0.5 size-4 shrink-0" aria-hidden />
      {text}
    </p>
  );
}
