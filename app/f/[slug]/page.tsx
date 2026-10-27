import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";

import { PublicLeadForm } from "@/components/leads/public-form";
import type { Market } from "@/lib/credits/plans";
import { createSupabaseServiceClient } from "@/lib/db/service";
import { whatsAppLink } from "@/lib/leads/whatsapp";
import { readFields, pickUtm } from "@/lib/leads/validation";

/**
 * Public hosted lead form (spec §7.4 #11): fast, mobile-first, brand-coloured.
 * Readable by anyone with the link, embeddable in an iframe (CSP allows /f/*).
 */
const loadForm = cache(async (slug: string) => {
  if (!/^[a-z0-9-]{4,60}$/.test(slug)) return null;
  const svc = createSupabaseServiceClient();
  if (!svc) return null;
  const { data } = await svc
    .from("forms")
    .select(
      "id, slug, title, intro, fields, consent_text, whatsapp_opt_in_text, thank_you, whatsapp_number, accent, is_active, deleted_at, organizations!inner(name, market, deleted_at), brands!inner(whatsapp_number)",
    )
    .eq("slug", slug)
    .maybeSingle();
  if (!data || data.deleted_at) return null;
  const org = data.organizations as unknown as {
    name: string;
    market: Market;
    deleted_at: string | null;
  };
  if (org.deleted_at) return null;
  return {
    ...data,
    org,
    brandWhatsapp: (data.brands as unknown as { whatsapp_number: string | null }).whatsapp_number,
  };
});

export async function generateMetadata({ params }: PageProps<"/f/[slug]">): Promise<Metadata> {
  const form = await loadForm((await params).slug);
  return {
    title: form ? `${form.title} · ${form.org.name}` : "Form not found",
    robots: { index: false },
  };
}

export default async function HostedFormPage({ params, searchParams }: PageProps<"/f/[slug]">) {
  const { slug } = await params;
  const query = await searchParams;
  const form = await loadForm(slug);
  if (!form) notFound();
  const embed = query.embed === "1";
  const chat = whatsAppLink(
    form.whatsapp_number || form.brandWhatsapp,
    form.org.market,
    `Hi ${form.org.name}, I just filled in your form.`,
  );
  const utm = pickUtm(
    Object.fromEntries(Object.entries(query).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v])),
  );

  return (
    <main
      className={
        embed
          ? "bg-surface px-4 py-6"
          : "flex min-h-dvh justify-center bg-paper px-4 py-10 sm:py-16"
      }
      style={{ ["--form-accent" as string]: form.accent }}
    >
      <div className={embed ? "" : "w-full max-w-lg"}>
        {!embed ? (
          // The business's colour as a marker, not as text colour: an owner-picked colour
          // can't be relied on for readable contrast in both light and dark themes.
          <p className="mb-6 flex items-center gap-2 text-sm font-medium text-ink">
            <span
              aria-hidden
              className="size-2.5 rounded-full"
              style={{ backgroundColor: form.accent }}
            />
            {form.org.name}
          </p>
        ) : null}
        {form.is_active ? (
          <PublicLeadForm
            slug={form.slug}
            title={form.title}
            intro={form.intro}
            fields={readFields(form.fields)}
            consentText={form.consent_text}
            whatsappOptInText={form.whatsapp_opt_in_text}
            thankYou={form.thank_you}
            chatLink={chat}
            businessName={form.org.name}
            utm={utm}
          />
        ) : (
          <div className="rounded-card border border-line bg-surface p-6">
            <h1 className="font-display text-2xl">This form is closed</h1>
            <p className="mt-2 text-muted">
              {form.org.name} isn&apos;t taking enquiries through this form right now.
            </p>
            {chat ? (
              <a
                href={chat}
                className="mt-4 inline-flex h-11 items-center rounded-input px-4 font-medium text-white"
                style={{ backgroundColor: form.accent }}
              >
                Message them on WhatsApp
              </a>
            ) : null}
          </div>
        )}
        {!embed ? (
          <p className="mt-8 text-center text-xs text-muted">
            Form by {form.org.name}. Powered by Funnel Aether.
          </p>
        ) : null}
      </div>
    </main>
  );
}
