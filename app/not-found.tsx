import Link from "next/link";

import { Button } from "@/components/ui/button";

export default function NotFound() {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-paper px-4">
      <div className="flex max-w-md flex-col items-center gap-3 text-center">
        <p className="font-mono text-sm text-muted">404</p>
        <h1 className="font-display text-2xl">We couldn&apos;t find that page</h1>
        <p className="text-muted">The link may be old, or you may not have access to it.</p>
        <Button asChild className="mt-2">
          <Link href="/">Go to the home page</Link>
        </Button>
      </div>
    </main>
  );
}
