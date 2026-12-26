import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { PageHeader } from "@/components/app/coming-soon";
import { ContentPlanner } from "@/components/planning/content-planner";
import { StateBlock } from "@/components/ui/misc";
import { Button } from "@/components/ui/button";
import { canEdit, requireOrg } from "@/lib/auth/session";
import { getPrimaryBrand } from "@/lib/brands";
import { draftsLeftToday, typicalEstimates } from "@/lib/credits/estimates";
import { can } from "@/lib/credits/plans";
import { createSupabaseServiceClient } from "@/lib/db/service";
import { planningPreviewAllowed } from "@/lib/planning/local-mode";
import {
  addCalendarDays,
  isPlannerTimezone,
  organisationDate,
  parseSignals,
} from "@/lib/planning/plan";
import { templatesFor } from "@/lib/templates";

export const metadata: Metadata = { title: "Content plan" };

export default async function PlanPage({ params }: PageProps<"/[org]/plan">) {
  const { org: slug } = await params;
  const session = await requireOrg(slug);
  const { org, db, role } = session;
  if (!planningPreviewAllowed(session)) notFound();
  if (org.status !== "active" || !canEdit(role) || !can(org, "social_assets")) notFound();

  // Exactly the same active primary brand as the existing Create workflow.
  // No org or brand identifier is accepted from form/query input.
  const brand = await getPrimaryBrand(db, org.id);
  if (!brand)
    return (
      <StateBlock title="Set up your brand first">Add an active brand before planning.</StateBlock>
    );
  const now = new Date();
  const from = new Date(now.getTime() - 7 * 86_400_000).toISOString();
  const to = now.toISOString();
  const svc = createSupabaseServiceClient();
  const [metrics, estimates, dailyLeft] = await Promise.all([
    db.rpc("org_metrics", { p_org: org.id, p_from: from, p_to: to }),
    typicalEstimates(svc, org),
    draftsLeftToday(svc, org),
  ]);
  const signals = parseSignals(metrics.error ? null : metrics.data, from, to);
  const timezone = isPlannerTimezone(org.timezone) ? org.timezone : "UTC";
  const tomorrow = addCalendarDays(organisationDate(now, timezone), 1);

  return (
    <>
      <PageHeader
        title="Content plan"
        description="Build a suggested seven-day plan before writing or approving any content."
        actions={
          <Button asChild variant="outline">
            <Link href={`/${slug}/create`}>Back to Create</Link>
          </Button>
        }
      />
      <ContentPlanner
        key={org.id + ":" + brand.id}
        brandId={brand.id}
        context={{
          brandName: brand.name.slice(0, 120),
          industry: (brand.industry ?? "").slice(0, 120),
          defaults: {
            offer: (brand.offer ?? "").slice(0, 300),
            audience: (brand.audience ?? "").slice(0, 300),
          },
          tone: brand.tone_sliders,
          timezone,
          earliestStart: tomorrow,
          latestStart: addCalendarDays(tomorrow, 89),
          signals,
          isDemo: org.is_demo,
        }}
        studio={{
          slug,
          brandName: brand.name,
          defaults: {
            offer: (brand.offer ?? "").slice(0, 300),
            audience: (brand.audience ?? "").slice(0, 300),
          },
          templates: templatesFor(org.market),
          estimates,
          balance: org.credit_balance_milli,
          dailyLeft,
          canGenerate: canEdit(role),
        }}
      />
    </>
  );
}
