"use client";

import { ErrorState } from "@/components/app/error-state";

export default function RootError({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-paper px-4">
      <ErrorState error={error} retry={retry} homeHref="/" />
    </main>
  );
}
