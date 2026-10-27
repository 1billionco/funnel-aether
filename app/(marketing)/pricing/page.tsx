import type { Metadata } from "next";
import Link from "next/link";
import { headers } from "next/headers";
import { Check } from "lucide-react";

import { Button } from "@/components/ui/button";
import { planLines } from "@/lib/credits/plan-lines";
import { PLANS, type Market } from "@/lib/credits/plans";
import { formatMoney } from "@/lib/format";
import { countryHint } from "@/lib/geo";
import { cn } from "@/lib/utils";

export const metadata: Metadata = {
  title: "Pricing",
  description:
    "Free Starter, Growth and Advanced plans in pounds or naira. Every plan includes the approval queue: nothing goes out until you approve it.",
  alternates: { canonical: "/pricing" },
};

const EXTRAS: Record<"free" | "growth" | "advanced", string[]> = {
  free: ["Approval queue for every AI draft", "Hosted lead form with scoring"],
  growth: [
    "Everything in Free",
    "Smarter AI model when a draft needs it",
    "Lead score breakdown",
    "Onboarding webinar",
  ],
  advanced: [
    "Everything in Growth",
    "Where your leads came from (attribution)",
    "Monthly 60-minute strategy review",
  ],
};

export default async function PricingPage({ searchParams }: PageProps<"/pricing">) {
  const sp = await searchParams;
  const asked = sp.currency === "NGN" ? "NG" : sp.currency === "GBP" ? "UK" : null;
  const market: Market = asked ?? (countryHint(await headers()) === "NG" ? "NG" : "UK");
  const currency = market === "UK" ? "GBP" : "NGN";

  return (
    <div className="mx-auto max-w-6xl px-4 py-12 md:px-8 md:py-16">
      <h1 className="font-display text-3xl md:text-4xl">Pricing</h1>
      <p className="mt-2 max-w-2xl text-muted">
        Start free. Every plan includes the approval queue: nothing goes out until you approve it.
      </p>

      <nav
        aria-label="Currency"
        className="mt-6 inline-flex rounded-full border border-line bg-surface p-1 text-sm"
      >
        {(["UK", "NG"] as const).map((m) => (
          <Link
            key={m}
            href={`/pricing?currency=${m === "UK" ? "GBP" : "NGN"}`}
            aria-current={market === m ? "page" : undefined}
            className={cn(
              "rounded-full px-4 py-2",
              market === m ? "bg-primary text-on-primary" : "text-muted hover:text-ink",
            )}
          >
            {m === "UK" ? "£ United Kingdom" : "₦ Nigeria"}
          </Link>
        ))}
      </nav>

      <ul className="mt-8 grid gap-4 md:grid-cols-3">
        {(["free", "growth", "advanced"] as const).map((p) => {
          const price = PLANS[p].price[market];
          return (
            <li
              key={p}
              className={cn(
                "flex flex-col gap-5 rounded-card border bg-surface p-6",
                p === "growth" ? "border-primary" : "border-line",
              )}
            >
              <div>
                <h2 className="font-medium">{PLANS[p].name}</h2>
                <p className="mt-2">
                  <span className="font-display text-4xl">{formatMoney(price, currency)}</span>
                  {price ? <span className="text-muted"> a month</span> : null}
                </p>
              </div>
              <ul className="flex flex-1 flex-col gap-2 text-sm">
                {[
                  ...EXTRAS[p].filter((l) => l.startsWith("Everything")),
                  ...planLines(p, market),
                  ...EXTRAS[p].filter((l) => !l.startsWith("Everything")),
                ].map((line) => (
                  <li key={line} className="flex gap-2">
                    <Check className="mt-0.5 size-4 shrink-0 text-primary-fg" aria-hidden />
                    {line}
                  </li>
                ))}
              </ul>
              <Button asChild variant={p === "growth" ? "primary" : "outline"}>
                <Link href="/waitlist">
                  {p === "free" ? "Join the beta" : `Start with ${PLANS[p].name}`}
                </Link>
              </Button>
            </li>
          );
        })}
      </ul>

      <div className="mt-10 grid gap-6 md:grid-cols-2">
        <section
          aria-labelledby="credits-title"
          className="rounded-card border border-line bg-surface p-6"
        >
          <h2 id="credits-title" className="font-medium">
            How AI credits work
          </h2>
          <p className="mt-2 text-sm text-muted">
            Each draft uses a small part of a credit, depending on its length and the AI model. You
            see the estimate before you generate and the actual cost after. Your plan&apos;s credits
            refresh every month.
          </p>
        </section>
        <section
          aria-labelledby="packs-title"
          className="rounded-card border border-line bg-surface p-6"
        >
          <h2 id="packs-title" className="font-medium">
            Pay as you go in Nigeria
          </h2>
          <p className="mt-2 text-sm text-muted">
            Nigerian businesses can buy extra credit packs on any plan, paid through Paystack. Pack
            credits carry over from month to month. You&apos;ll see the current pack prices in the
            app.
          </p>
        </section>
      </div>
      <p className="mt-6 text-sm text-muted">
        Cancel any time; you keep your leads, drafts and brand on the Free plan. Card payments in
        the UK are handled by Stripe and in Nigeria by Paystack. We never see or store your card
        details.
      </p>
    </div>
  );
}
