import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { FlaskConical } from "lucide-react";

import { completeTestCheckout, testSubscriptionEvent } from "@/app/(app)/[org]/_actions/billing";
import { PageHeader } from "@/components/app/coming-soon";
import { Button } from "@/components/ui/button";
import { requireOrg } from "@/lib/auth/session";
import { billingMode, packMode, providerFor } from "@/lib/billing/mode";
import { PLANS, type PlanId } from "@/lib/credits/plans";
import { parseEnv } from "@/lib/env";
import { formatMoney } from "@/lib/format";

export const metadata: Metadata = { title: "Test checkout" };

/**
 * Stand-in for the provider's checkout and portal while testing locally
 * (BILLING_MOCK=1 with a local database). 404 everywhere else.
 */
export default async function TestCheckoutPage({
  params,
  searchParams,
}: PageProps<"/[org]/billing/test-checkout">) {
  const { org: slug } = await params;
  const sp = await searchParams;
  const { org, db, role } = await requireOrg(slug);
  const env = parseEnv();
  if (
    role !== "owner" ||
    (billingMode(env, providerFor(org.market)) !== "mock" && packMode(env) !== "mock")
  )
    notFound();

  if (sp.manage) {
    return (
      <div className="flex max-w-lg flex-col gap-4">
        <PageHeader title="Manage billing (test)" />
        <Banner />
        <form action={testSubscriptionEvent.bind(null, slug)} className="flex flex-wrap gap-2">
          <Button type="submit" name="action" value="fail" variant="outline">
            Simulate a failed renewal
          </Button>
          <Button type="submit" name="action" value="cancel" variant="danger">
            Cancel my plan
          </Button>
        </form>
      </div>
    );
  }

  const id = typeof sp.c === "string" ? sp.c : "";
  const { data: c } = /^[0-9a-f-]{36}$/.test(id)
    ? await db
        .from("billing_checkouts")
        .select("id, kind, plan, credits, amount_minor, currency, status")
        .eq("id", id)
        .maybeSingle()
    : { data: null };
  if (!c || c.status !== "pending") notFound();

  return (
    <div className="flex max-w-lg flex-col gap-4">
      <PageHeader title="Test checkout" />
      <Banner />
      <div className="rounded-card border border-line bg-surface p-5">
        <p className="text-sm text-muted">You&apos;re paying for</p>
        <p className="mt-1 font-medium">
          {c.kind === "credit_pack"
            ? `${c.credits} credits`
            : `${PLANS[c.plan as PlanId].name} plan, monthly`}
        </p>
        <p className="mt-2 font-display text-3xl">
          {formatMoney(c.amount_minor / 100, c.currency)}
        </p>
      </div>
      <form action={completeTestCheckout.bind(null, slug)} className="flex flex-wrap gap-2">
        <input type="hidden" name="checkout" value={c.id} />
        <Button type="submit" name="outcome" value="pay" variant="approve">
          Pay (test)
        </Button>
        <Button type="submit" name="outcome" value="decline" variant="outline">
          Decline (test)
        </Button>
      </form>
    </div>
  );
}

function Banner() {
  return (
    <p className="flex items-start gap-2 rounded-card border border-info/30 bg-info/10 p-3 text-sm text-info-fg">
      <FlaskConical className="mt-0.5 size-4 shrink-0" aria-hidden />
      Test payments: nothing is charged. This page stands in for Stripe or Paystack while testing
      locally, and goes through the same steps as a real payment confirmation.
    </p>
  );
}
