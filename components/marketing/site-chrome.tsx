import Link from "next/link";

import { Wordmark } from "@/components/app/wordmark";
import { Button } from "@/components/ui/button";

import { CookieSettingsLink } from "./cookie-consent";

const NAV = [
  { href: "/#how-it-works", label: "How it works" },
  { href: "/pricing", label: "Pricing" },
  { href: "/#faq", label: "FAQ" },
];

export function SiteHeader() {
  return (
    <header className="border-b border-line bg-paper">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-2 px-4 py-3 md:px-8">
        <Wordmark />
        <nav aria-label="Site" className="flex items-center gap-1 text-sm">
          <ul className="hidden items-center gap-1 md:flex">
            {NAV.map((n) => (
              <li key={n.href}>
                <Link href={n.href} className="rounded-input px-3 py-2 text-muted hover:text-ink">
                  {n.label}
                </Link>
              </li>
            ))}
          </ul>
          <Link
            href="/sign-in"
            className="rounded-input px-2 py-2 whitespace-nowrap text-muted hover:text-ink sm:px-3"
          >
            Sign in
          </Link>
          <Button asChild size="sm">
            <Link href="/waitlist">Join the beta</Link>
          </Button>
        </nav>
      </div>
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer className="border-t border-line bg-paper">
      <div className="mx-auto flex max-w-6xl flex-col gap-4 px-4 py-8 text-sm text-muted md:flex-row md:items-center md:justify-between md:px-8">
        <p>Funnel Aether · AI drafts, you decide.</p>
        <ul className="flex flex-wrap gap-x-4 gap-y-2">
          <li>
            <Link href="/pricing" className="hover:text-ink">
              Pricing
            </Link>
          </li>
          <li>
            <Link href="/privacy" className="hover:text-ink">
              Privacy
            </Link>
          </li>
          <li>
            <Link href="/terms" className="hover:text-ink">
              Terms
            </Link>
          </li>
          <li>
            <CookieSettingsLink />
          </li>
        </ul>
      </div>
    </footer>
  );
}
