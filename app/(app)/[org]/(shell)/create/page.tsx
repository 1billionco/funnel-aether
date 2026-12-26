import type { Metadata } from "next";
import Link from "next/link";

import { PageHeader } from "@/components/app/coming-soon";
import { CreateStudio } from "@/components/create/create-studio";
import { Button } from "@/components/ui/button";
import { StateBlock } from "@/components/ui/misc";
import { canEdit, requireOrg } from "@/lib/auth/session";
import { getPrimaryBrand } from "@/lib/brands";
import { can } from "@/lib/credits/plans";
import { planningPreviewAllowed, localPlanningEnabled } from "@/lib/planning/local-mode";
import { draftsLeftToday, typicalEstimates } from "@/lib/credits/estimates";
import { createSupabaseServiceClient } from "@/lib/db/service";
import { templatesFor } from "@/lib/templates";

export const metadata: Metadata = { title: "Create" };

export default async function CreatePage({ params, searchParams }: PageProps<"/[org]/create">) {
  const { org: slug } = await params;
  const sp = await searchParams;
  const session = await requireOrg(slug);
  const { org, db, role } = session;
  const brand = await getPrimaryBrand(db, org.id);
  if (!brand)
    return (
      <StateBlock title="Set up your brand first">The AI needs to know how you sound.</StateBlock>
    );
  const svc = createSupabaseServiceClient();
  const [estimates, dailyLeft] = await Promise.all([
    typicalEstimates(svc, org),
    draftsLeftToday(svc, org),
  ]);

  return (
    <>
      <PageHeader
        title="Create"
        description="Describe what you need. The AI drafts it in your voice; you approve it in Review."
        actions={
          planningPreviewAllowed(session) &&
          org.status === "active" &&
          canEdit(role) &&
          can(org, "social_assets") ? (
            <Button asChild variant="outline">
              <Link href={`/${slug}/plan`}>
                {localPlanningEnabled()
                  ? "Plan a week (local test)"
                  : "Plan a week (founder preview)"}
              </Link>
            </Button>
          ) : null
        }
      />
      {!localPlanningEnabled() && planningPreviewAllowed(session) ? (
        <p className="mb-3 rounded-card border border-line bg-surface p-3 text-sm">
          Private founder preview: plan and draft with synthetic text, attach or generate a
          reviewable image, then simulate scheduling. No external posts or emails are part of this
          test.
        </p>
      ) : null}
      <CreateStudio
        slug={slug}
        brandName={brand.name}
        defaults={{ offer: brand.offer ?? "", audience: brand.audience ?? "" }}
        templates={templatesFor(org.market)}
        estimates={estimates}
        balance={org.credit_balance_milli}
        dailyLeft={dailyLeft}
        canGenerate={canEdit(role)}
        initialTemplateId={typeof sp.template === "string" ? sp.template : undefined}
      />
    </>
  );
}
