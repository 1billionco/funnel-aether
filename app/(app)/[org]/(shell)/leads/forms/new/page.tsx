import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";

import { PageHeader } from "@/components/app/coming-soon";
import { FormEditor } from "@/components/leads/form-editor";
import { Card, CardContent } from "@/components/ui/card";
import { StateBlock } from "@/components/ui/misc";
import { canEdit, requireOrg } from "@/lib/auth/session";
import { defaultFormCopy } from "@/lib/leads/forms";

export const metadata: Metadata = { title: "New form" };

export default async function NewFormPage({ params }: PageProps<"/[org]/leads/forms/new">) {
  const { org: slug } = await params;
  const { org, role } = await requireOrg(slug);
  if (!canEdit(role)) return <StateBlock title="Only owners and editors can create forms" />;
  const copy = defaultFormCopy(org.name, org.market);
  return (
    <>
      <Link
        href={`/${slug}/leads?tab=forms`}
        className="mb-4 inline-flex items-center gap-1 text-sm text-muted hover:text-ink"
      >
        <ArrowLeft className="size-4" aria-hidden /> Forms
      </Link>
      <PageHeader
        title="New lead form"
        description="We've written a starting version. Change anything you like, then create it to get your link and QR code."
      />
      <Card className="max-w-2xl">
        <CardContent className="pt-5">
          <FormEditor
            slug={slug}
            formId={null}
            initial={{
              title: copy.title,
              intro: copy.intro,
              fields: copy.fields,
              consentText: copy.consentText,
              whatsappOptInText: copy.whatsappOptInText,
              thankYou: copy.thankYou,
              whatsappNumber: "",
              accent: "#0F766E",
              isActive: true,
            }}
          />
        </CardContent>
      </Card>
    </>
  );
}
