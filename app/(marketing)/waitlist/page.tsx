import type { Metadata } from "next";
import Link from "next/link";
import { headers } from "next/headers";

import { countryHint } from "@/lib/geo";

import { WaitlistForm } from "./waitlist-form";

export const metadata: Metadata = {
  title: "Join the beta",
  description:
    "We're opening Funnel Aether to small businesses in the UK and Nigeria in small groups.",
  alternates: { canonical: "/waitlist" },
};

export default async function WaitlistPage() {
  const market = countryHint(await headers()) === "NG" ? "NG" : "UK";
  return (
    <div className="mx-auto grid max-w-5xl gap-10 px-4 py-12 md:grid-cols-2 md:px-8 md:py-16">
      <div>
        <h1 className="font-display text-3xl md:text-4xl">Join the beta</h1>
        <p className="mt-3 text-muted">
          We&apos;re opening Funnel Aether to small businesses in the UK and Nigeria in small
          groups, so we can help each one get set up properly. Leave your email and we&apos;ll let
          you know when there&apos;s a place.
        </p>
        <p className="mt-4 text-sm text-muted">
          Already have an invite code?{" "}
          <Link href="/sign-up" className="text-primary-fg underline underline-offset-4">
            Create your account
          </Link>
          .
        </p>
        <p className="mt-2 text-sm text-muted">
          We only use your email for this. See the{" "}
          <Link href="/privacy" className="underline underline-offset-4">
            privacy notice
          </Link>
          .
        </p>
      </div>
      <div className="rounded-card border border-line bg-surface p-6">
        <WaitlistForm defaultMarket={market} />
      </div>
    </div>
  );
}
