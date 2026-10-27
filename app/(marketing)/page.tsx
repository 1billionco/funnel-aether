import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, Check, CircleCheck, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { PLANS } from "@/lib/credits/plans";
import { formatMoney } from "@/lib/format";

export const metadata: Metadata = {
  title: { absolute: "Funnel Aether: your whole marketing funnel in one place" },
  description:
    "AI drafts your posts, emails and WhatsApp messages in your brand's voice, scores your leads and runs your follow-ups. You approve everything before it goes out.",
  alternates: { canonical: "/" },
};

const PHASES = [
  {
    name: "Attract",
    ai: "Drafts posts for Instagram, Facebook, TikTok, LinkedIn and X, plus SEO briefs, in your brand's voice.",
    you: "Approve the voice and every claim before anything is used.",
  },
  {
    name: "Convert",
    ai: "Scores each new lead from your forms, with the reasons spelled out.",
    you: "Decide your offer, your form's questions and who to call first.",
  },
  {
    name: "Engage",
    ai: "Drafts email sequences and ready-to-send WhatsApp messages.",
    you: "Approve every step and switch the campaign on. Only people who opted in get emails.",
  },
  {
    name: "Analyse",
    ai: "Writes a plain-English weekly summary and flags what changed.",
    you: "Decide what it means for your business and what to do next.",
  },
  {
    name: "Optimise",
    ai: "Suggests a next step when something changes, like leads dropping.",
    you: "Choose what to try. New drafts still come to you for approval.",
  },
];

const FAQ = [
  {
    q: "Does it post or send anything on its own?",
    a: "No. Every AI draft waits in your Review queue until you approve it. Emails go out only in campaigns you've switched on, and only to people who agreed to hear from you. Social posts and WhatsApp messages are ready-to-post: you copy them or tap to share.",
  },
  {
    q: "Will it sound like my business?",
    a: "You tell it how you sound (tone, words to use and avoid, rules to follow) and can add past posts or emails. Each draft gets a brand-match score with the reasons, and you can edit anything before you approve it.",
  },
  {
    q: "Does it work with WhatsApp?",
    a: "Yes, as ready-to-send messages and click-to-chat links. It doesn't send WhatsApp messages for you.",
  },
  {
    q: "How do AI credits work?",
    a: "Each draft uses a small part of a credit, depending on its length. You see the estimate before you generate and the actual cost after. Your plan's credits refresh every month; in Nigeria you can also buy credit packs that carry over.",
  },
  {
    q: "Will it work on my phone or a slow connection?",
    a: "Yes. It's built for phones first, and Lite mode turns off fonts, charts and images so pages load faster on patchy data.",
  },
  {
    q: "Where is my data?",
    a: "Your database is in London. Some services we use, such as the AI model and email delivery, process data in the US. The privacy notice lists each one.",
  },
  {
    q: "Can I cancel?",
    a: "Yes, any time. You keep your leads, drafts and brand on the Free plan.",
  },
];

export default function HomePage() {
  return (
    <>
      <section className="mx-auto grid max-w-6xl gap-10 px-4 py-12 md:grid-cols-[1.1fr_1fr] md:items-center md:px-8 md:py-20">
        <div className="flex flex-col gap-6">
          <p className="font-mono text-xs tracking-wide text-muted uppercase">
            For small businesses in the UK and Nigeria
          </p>
          <h1 className="font-display text-3xl leading-tight md:text-5xl">
            Your whole marketing funnel in one place. AI drafts, you decide.
          </h1>
          <p className="max-w-xl text-lg text-muted">
            Funnel Aether writes your posts, emails and WhatsApp messages in your brand&apos;s
            voice, scores the leads from your forms, and drafts your follow-ups. You approve
            everything before it goes out.
          </p>
          <div className="flex flex-wrap gap-3">
            <Button asChild size="lg">
              <Link href="/waitlist">
                Join the beta <ArrowRight />
              </Link>
            </Button>
            <Button asChild size="lg" variant="outline">
              <Link href="/sign-up">I have an invite code</Link>
            </Button>
          </div>
        </div>
        <ApprovalPreview />
      </section>

      <section
        id="how-it-works"
        aria-labelledby="how-title"
        className="border-t border-line bg-surface"
      >
        <div className="mx-auto max-w-6xl px-4 py-12 md:px-8 md:py-16">
          <h2 id="how-title" className="font-display text-2xl md:text-3xl">
            The AI does the drafting. You stay in charge.
          </h2>
          <p className="mt-2 max-w-2xl text-muted">
            Five steps of a marketing funnel, each split the same way: the AI proposes, you decide.
          </p>
          <ol className="mt-8 grid gap-4 md:grid-cols-5">
            {PHASES.map((p, i) => (
              <li
                key={p.name}
                className="flex flex-col gap-3 rounded-card border border-line bg-paper p-4"
              >
                <p className="font-mono text-xs text-muted">0{i + 1}</p>
                <h3 className="font-medium">{p.name}</h3>
                <div>
                  <p className="text-xs font-medium tracking-wide text-primary-fg uppercase">
                    AI drafts
                  </p>
                  <p className="mt-1 text-sm">{p.ai}</p>
                </div>
                <div>
                  <p className="text-xs font-medium tracking-wide text-muted uppercase">
                    You decide
                  </p>
                  <p className="mt-1 text-sm">{p.you}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section
        aria-labelledby="who-title"
        className="mx-auto max-w-6xl px-4 py-12 md:px-8 md:py-16"
      >
        <h2 id="who-title" className="font-display text-2xl md:text-3xl">
          Made for how you work
        </h2>
        <div className="mt-8 grid gap-6 md:grid-cols-2">
          <UseCase
            title="If you run a service business in the UK"
            points={[
              "One brand voice across LinkedIn, email and your website, whoever on the team is writing",
              "Lead forms that score enquiries so you know who to call first",
              "Email sequences that only go to people who opted in, with one-click unsubscribe",
              "Prices in pounds, and a full desktop view",
            ]}
          />
          <UseCase
            title="If you sell in Nigeria"
            points={[
              "WhatsApp-ready messages, Status posts and click-to-chat links",
              "Instagram, Facebook and TikTok posts, with a video script for TikTok",
              "Works on your phone, with Lite mode for slow or expensive data",
              "Prices in naira, and pay-as-you-go credit packs",
            ]}
          />
        </div>
      </section>

      <section aria-labelledby="pricing-title" className="border-t border-line bg-surface">
        <div className="mx-auto max-w-6xl px-4 py-12 md:px-8 md:py-16">
          <h2 id="pricing-title" className="font-display text-2xl md:text-3xl">
            Start free. Upgrade when it&apos;s working for you.
          </h2>
          <ul className="mt-8 grid gap-4 md:grid-cols-3">
            {(["free", "growth", "advanced"] as const).map((p) => (
              <li key={p} className="rounded-card border border-line bg-paper p-5">
                <p className="font-medium">{PLANS[p].name}</p>
                <p className="mt-2 font-display text-2xl">
                  {formatMoney(PLANS[p].price.UK, "GBP")}
                  <span className="text-base text-muted"> or </span>
                  {formatMoney(PLANS[p].price.NG, "NGN")}
                  {PLANS[p].price.UK ? <span className="text-sm text-muted"> a month</span> : null}
                </p>
              </li>
            ))}
          </ul>
          <p className="mt-4">
            <Link
              href="/pricing"
              className="inline-flex items-center gap-1 text-primary-fg underline-offset-4 hover:underline"
            >
              Compare plans <ArrowRight className="size-4" aria-hidden />
            </Link>
          </p>
        </div>
      </section>

      <section
        id="faq"
        aria-labelledby="faq-title"
        className="mx-auto max-w-3xl px-4 py-12 md:px-8 md:py-16"
      >
        <h2 id="faq-title" className="font-display text-2xl md:text-3xl">
          Questions
        </h2>
        <dl className="mt-6 divide-y divide-line">
          {FAQ.map((f) => (
            <div key={f.q} className="py-4">
              <dt className="font-medium">{f.q}</dt>
              <dd className="mt-1 text-muted">{f.a}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="border-t border-line bg-surface">
        <div className="mx-auto flex max-w-6xl flex-col items-start gap-4 px-4 py-12 md:flex-row md:items-center md:justify-between md:px-8">
          <div>
            <h2 className="font-display text-2xl">We&apos;re opening up in small groups</h2>
            <p className="mt-1 text-muted">
              Join the waitlist and we&apos;ll email you when there&apos;s a place.
            </p>
          </div>
          <Button asChild size="lg">
            <Link href="/waitlist">Join the waitlist</Link>
          </Button>
        </div>
      </section>
    </>
  );
}

function UseCase({ title, points }: { title: string; points: string[] }) {
  return (
    <div className="rounded-card border border-line bg-surface p-6">
      <h3 className="font-medium">{title}</h3>
      <ul className="mt-4 flex flex-col gap-2">
        {points.map((p) => (
          <li key={p} className="flex gap-2 text-sm">
            <Check className="mt-0.5 size-4 shrink-0 text-primary-fg" aria-hidden />
            {p}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** An illustration of the core idea, built from plain HTML (no image to download). */
function ApprovalPreview() {
  return (
    <figure
      aria-label="Example: a draft waiting for your approval"
      className="rounded-card border border-line bg-surface p-5 shadow-soft"
    >
      <div className="flex items-center justify-between">
        <span className="rounded-full bg-amber-tint px-2.5 py-0.5 text-xs font-medium text-amber-ink">
          Waiting for you
        </span>
        <span className="text-xs text-muted">Instagram · Drafted by AI</span>
      </div>
      <p className="mt-4 text-sm leading-relaxed">
        Weekend offer: 10% off every blender until Sunday. Send us a WhatsApp message and we&apos;ll
        deliver across Lagos. 🛒
      </p>
      <p className="mt-3 flex items-center gap-1.5 text-xs text-muted">
        <CircleCheck className="size-3.5 text-approve-fg" aria-hidden /> Sounds like your past
        writing
      </p>
      <div className="mt-5 flex gap-2" aria-hidden>
        <span className="inline-flex h-9 items-center gap-1.5 rounded-input bg-approve px-3 text-sm font-medium text-white">
          <Check className="size-4" /> Approve
        </span>
        <span className="inline-flex h-9 items-center rounded-input border border-line px-3 text-sm">
          Edit
        </span>
        <span className="inline-flex h-9 items-center gap-1.5 rounded-input border border-line px-3 text-sm">
          <X className="size-4" /> Reject
        </span>
      </div>
      <figcaption className="sr-only">
        An AI draft for Instagram, with Approve, Edit and Reject buttons. Nothing goes out until you
        approve it.
      </figcaption>
    </figure>
  );
}
