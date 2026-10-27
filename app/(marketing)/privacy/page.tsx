import type { Metadata } from "next";

import { LegalPage } from "@/components/marketing/legal-page";
import { PRIVACY_MD, PRIVACY_UPDATED } from "@/content/legal/privacy";

export const metadata: Metadata = {
  title: "Privacy notice (draft)",
  description: "How Funnel Aether uses personal data. Draft, under legal review.",
  alternates: { canonical: "/privacy" },
};

export default function PrivacyPage() {
  return <LegalPage title="Privacy notice" updated={PRIVACY_UPDATED} markdown={PRIVACY_MD} />;
}
