import type { Metadata } from "next";

import { LegalPage } from "@/components/marketing/legal-page";
import { TERMS_MD, TERMS_UPDATED } from "@/content/legal/terms";

export const metadata: Metadata = {
  title: "Terms (draft)",
  description:
    "The terms for using Funnel Aether, including data processing terms. Draft, under legal review.",
  alternates: { canonical: "/terms" },
};

export default function TermsPage() {
  return <LegalPage title="Terms of service" updated={TERMS_UPDATED} markdown={TERMS_MD} />;
}
