import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";

import { PageHeader } from "@/components/app/coming-soon";
import { CampaignDetailsForm } from "@/components/campaigns/campaign-forms";
import { Card, CardContent } from "@/components/ui/card";
import { StateBlock } from "@/components/ui/misc";
import { canEdit, requireOrg } from "@/lib/auth/session";
import { readAudience } from "@/lib/campaigns/rules";
import { listForms } from "@/lib/leads/queries";

export const metadata: Metadata = { title: "New campaign" };

export default async function NewCampaignPage({ params }: PageProps<"/[org]/campaigns/new">) {
  const { org: slug } = await params;
  const { org, db, role } = await requireOrg(slug);
  if (!canEdit(role)) return <StateBlock title="Only owners and editors can create campaigns" />;
  const forms = await listForms(db, org.id);
  return (
    <>
      <Link
        href={`/${slug}/campaigns`}
        className="mb-4 inline-flex items-center gap-1 text-sm text-muted hover:text-ink"
      >
        <ArrowLeft className="size-4" aria-hidden /> Campaigns
      </Link>
      <PageHeader
        title="New campaign"
        description="Choose who it's for. You'll add the emails next."
      />
      <Card className="max-w-2xl">
        <CardContent className="pt-5">
          <CampaignDetailsForm
            slug={slug}
            campaignId={null}
            forms={forms.map((f) => ({ id: f.id, title: f.title }))}
            initial={{ name: "", goal: "", aiFooter: false, audience: readAudience({}) }}
          />
        </CardContent>
      </Card>
    </>
  );
}
