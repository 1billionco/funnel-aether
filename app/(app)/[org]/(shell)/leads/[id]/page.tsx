import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Mail, MailCheck, MailX, MessageCircle, Phone } from "lucide-react";

import { EnrollLeadControl } from "@/components/campaigns/campaign-forms";
import { BandChip, ScoreReasons } from "@/components/leads/band-chip";
import { DeleteLeadButton, NoteForm, StatusSelect } from "@/components/leads/lead-controls";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { canEdit, requireOrg } from "@/lib/auth/session";
import { relativeTime } from "@/lib/format";
import { STATUS_LABELS } from "@/lib/leads/labels";
import { getLead, type LeadEvent } from "@/lib/leads/queries";
import { whatsAppLink } from "@/lib/leads/whatsapp";

export const metadata: Metadata = { title: "Lead" };

function describe(e: LeadEvent): string {
  const p = (e.payload ?? {}) as Record<string, unknown>;
  switch (e.type) {
    case "form_submitted":
      return p.resubmission ? "Filled in your form again" : "Filled in your form";
    case "created":
      return "Added by your team";
    case "imported":
      return "Imported from a CSV";
    case "status_change":
      return `Status changed to ${STATUS_LABELS[p.to as keyof typeof STATUS_LABELS] ?? String(p.to)}`;
    case "note":
      return String(p.text ?? "");
    case "email_sent":
      return `Sent “${String(p.subject ?? "an email")}”`;
    case "email_opened":
      return "Opened an email (indicative)";
    case "clicked":
      return "Clicked a link in an email";
    case "replied":
      return "Replied";
    case "unsubscribed":
      return "Unsubscribed from marketing emails";
    case "bounced":
      return "Email bounced";
    case "complained":
      return "Marked an email as spam";
    case "consent_given":
      return "Agreed to marketing emails";
    default:
      return e.type;
  }
}

export default async function LeadPage({ params }: PageProps<"/[org]/leads/[id]">) {
  const { org: slug, id } = await params;
  const { org, db, role } = await requireOrg(slug);
  const data = await getLead(db, org.id, id);
  if (!data) notFound();
  const { lead, events } = data;
  const { data: liveCampaigns } = await db
    .from("campaigns")
    .select("id, name")
    .eq("org_id", org.id)
    .eq("status", "active")
    .is("deleted_at", null);
  const editable = canEdit(role);
  const name = lead.name || lead.email || lead.phone || "Lead";
  const chat = whatsAppLink(
    lead.phone,
    org.market,
    `Hi ${lead.name?.split(" ")[0] ?? ""}, it's ${org.name}.`.replace("Hi ,", "Hi,"),
  );
  const emailConsent = lead.email_marketing_consent && !lead.unsubscribed_at;
  const utm = (lead.utm ?? {}) as Record<string, string>;

  return (
    <div className="flex flex-col gap-6">
      <Link
        href={`/${slug}/leads`}
        className="inline-flex items-center gap-1 text-sm text-muted hover:text-ink"
      >
        <ArrowLeft className="size-4" aria-hidden /> All leads
      </Link>
      <header className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="font-display text-2xl">{name}</h1>
          {lead.company ? <p className="text-muted">{lead.company}</p> : null}
        </div>
        <div className="self-start">
          <BandChip band={lead.score_band} score={lead.score} />
        </div>
      </header>

      <div className="flex flex-wrap gap-2">
        {chat ? (
          <Button asChild>
            <a href={chat} target="_blank" rel="noreferrer">
              <MessageCircle /> WhatsApp
            </a>
          </Button>
        ) : null}
        {lead.email ? (
          <Button asChild variant="outline">
            <a href={`mailto:${lead.email}`}>
              <Mail /> Email
            </a>
          </Button>
        ) : null}
        {lead.phone ? (
          <Button asChild variant="outline">
            <a href={`tel:${lead.phone.replace(/[^\d+]/g, "")}`}>
              <Phone /> Call
            </a>
          </Button>
        ) : null}
      </div>
      {chat && !lead.whatsapp_opt_in ? (
        <p className="-mt-3 text-sm text-muted">
          They haven&apos;t opted in to WhatsApp, so keep it to replying about their enquiry.
        </p>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
        <div className="flex flex-col gap-6">
          {lead.message ? (
            <Card>
              <CardHeader>
                <CardTitle>What they said</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="whitespace-pre-wrap">{lead.message}</p>
              </CardContent>
            </Card>
          ) : null}

          <Card>
            <CardHeader>
              <CardTitle>Timeline</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-5">
              {editable ? <NoteForm slug={slug} id={lead.id} /> : null}
              <ol className="flex flex-col gap-3">
                {events.map((e) => (
                  <li key={e.id} className="flex gap-3 text-sm">
                    <span className="w-24 shrink-0 text-muted">{relativeTime(e.at)}</span>
                    <span className={e.type === "note" ? "whitespace-pre-wrap" : ""}>
                      {describe(e)}
                    </span>
                  </li>
                ))}
              </ol>
            </CardContent>
          </Card>
        </div>

        <aside className="flex flex-col gap-6">
          <Card>
            <CardHeader>
              <CardTitle>Why this score</CardTitle>
            </CardHeader>
            <CardContent>
              <ScoreReasons reasons={lead.score_reasons} />
            </CardContent>
          </Card>
          <Card>
            <CardContent className="flex flex-col gap-4 pt-5">
              <StatusSelect slug={slug} id={lead.id} status={lead.status} disabled={!editable} />
              {editable && emailConsent && !lead.email_bounced_at ? (
                <EnrollLeadControl slug={slug} leadId={lead.id} campaigns={liveCampaigns ?? []} />
              ) : null}
              <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-2 text-sm">
                {lead.email ? (
                  <>
                    <dt className="text-muted">Email</dt>
                    <dd className="break-all">{lead.email}</dd>
                  </>
                ) : null}
                {lead.phone ? (
                  <>
                    <dt className="text-muted">Phone</dt>
                    <dd>{lead.phone}</dd>
                  </>
                ) : null}
                <dt className="text-muted">Added</dt>
                <dd>{relativeTime(lead.created_at)}</dd>
                {utm.utm_source || utm.ref ? (
                  <>
                    <dt className="text-muted">Came from</dt>
                    <dd>
                      {[utm.utm_source, utm.utm_campaign, utm.ref].filter(Boolean).join(" · ")}
                    </dd>
                  </>
                ) : null}
              </dl>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Consent</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-3 text-sm">
              <p className="flex items-start gap-2">
                {emailConsent ? (
                  <MailCheck className="mt-0.5 size-4 shrink-0 text-approve-fg" aria-hidden />
                ) : (
                  <MailX className="mt-0.5 size-4 shrink-0 text-muted" aria-hidden />
                )}
                <span>
                  {lead.unsubscribed_at
                    ? `Unsubscribed ${relativeTime(lead.unsubscribed_at)}. They won't get campaign emails.`
                    : emailConsent
                      ? `Agreed to marketing emails ${lead.consent_at ? relativeTime(lead.consent_at) : ""}.`
                      : "Hasn't agreed to marketing emails, so they won't be in email campaigns."}
                </span>
              </p>
              {emailConsent && lead.consent_text ? (
                <blockquote className="border-l-2 border-line pl-3 text-muted">
                  “{lead.consent_text}”
                </blockquote>
              ) : null}
              <p className="flex items-start gap-2">
                <MessageCircle
                  className={
                    lead.whatsapp_opt_in
                      ? "mt-0.5 size-4 shrink-0 text-approve-fg"
                      : "mt-0.5 size-4 shrink-0 text-muted"
                  }
                  aria-hidden
                />
                <span>
                  {lead.whatsapp_opt_in ? "Happy to chat on WhatsApp." : "No WhatsApp opt-in."}
                </span>
              </p>
            </CardContent>
          </Card>
          {editable ? <DeleteLeadButton slug={slug} id={lead.id} name={name} /> : null}
        </aside>
      </div>
    </div>
  );
}
