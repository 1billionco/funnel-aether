import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, PartyPopper } from "lucide-react";

import { PageHeader } from "@/components/app/coming-soon";
import { DeleteFormButton } from "@/components/leads/delete-form-button";
import { FormEditor, SharePanel } from "@/components/leads/form-editor";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { canEdit, requireOrg } from "@/lib/auth/session";
import { embedSnippet, publicFormUrl } from "@/lib/leads/forms";
import { readFields } from "@/lib/leads/validation";
import { isLiteMode } from "@/lib/lite-mode.server";
import { siteOrigin } from "@/lib/site-url";

export const metadata: Metadata = { title: "Lead form" };

export default async function FormPage({
  params,
  searchParams,
}: PageProps<"/[org]/leads/forms/[id]">) {
  const { org: slug, id } = await params;
  const created = (await searchParams).created === "1";
  const { org, db, role } = await requireOrg(slug);
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const { data: form } = await db
    .from("forms")
    .select("*")
    .eq("org_id", org.id)
    .eq("id", id)
    .is("deleted_at", null)
    .maybeSingle();
  if (!form) notFound();
  const origin = siteOrigin(await headers());
  const url = publicFormUrl(origin, form.slug);
  const editable = canEdit(role);

  return (
    <>
      <Link
        href={`/${slug}/leads?tab=forms`}
        className="mb-4 inline-flex items-center gap-1 text-sm text-muted hover:text-ink"
      >
        <ArrowLeft className="size-4" aria-hidden /> Forms
      </Link>
      <PageHeader
        title={form.title}
        description={`${form.submissions_count} submissions so far.`}
      />
      {created ? (
        <div
          role="status"
          className="mb-6 flex items-center gap-3 rounded-card border border-approve/30 bg-approve/10 p-4"
        >
          <PartyPopper className="size-5 text-approve-fg" aria-hidden />
          <p>Your form is live. Share the link or QR code below.</p>
        </div>
      ) : null}
      <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
        <Card>
          <CardHeader>
            <CardTitle>Form settings</CardTitle>
            <CardDescription>Changes go live as soon as you save.</CardDescription>
          </CardHeader>
          <CardContent>
            <FormEditor
              slug={slug}
              formId={form.id}
              disabled={!editable}
              initial={{
                title: form.title,
                intro: form.intro ?? "",
                fields: readFields(form.fields),
                consentText: form.consent_text,
                whatsappOptInText: form.whatsapp_opt_in_text ?? "",
                thankYou: form.thank_you ?? "",
                whatsappNumber: form.whatsapp_number ?? "",
                accent: form.accent,
                isActive: form.is_active,
              }}
            />
          </CardContent>
        </Card>
        <aside className="flex flex-col gap-6">
          <Card>
            <CardHeader>
              <CardTitle>Share</CardTitle>
            </CardHeader>
            <CardContent>
              <SharePanel
                url={url}
                embed={embedSnippet(origin, form.slug, form.title)}
                qrSvgUrl={`/api/forms/${form.id}/qr?format=svg`}
                qrPngUrl={`/api/forms/${form.id}/qr?format=png`}
                lite={await isLiteMode()}
              />
            </CardContent>
          </Card>
          {editable ? <DeleteFormButton slug={slug} id={form.id} /> : null}
        </aside>
      </div>
    </>
  );
}
