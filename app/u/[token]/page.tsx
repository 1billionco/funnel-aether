import type { Metadata } from "next";
import { revalidatePath } from "next/cache";
import { notFound } from "next/navigation";
import { CheckCircle2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { createSupabaseServiceClient } from "@/lib/db/service";
import { lookupUnsubscribe, unsubscribeByToken } from "@/lib/email/unsubscribe";

export const metadata: Metadata = { title: "Unsubscribe", robots: { index: false } };

async function confirm(token: string) {
  "use server";
  const svc = createSupabaseServiceClient();
  if (svc) await unsubscribeByToken(svc, token);
  revalidatePath(`/u/${token}`);
}

/**
 * The footer link. A single button press unsubscribes (link scanners that
 * pre-fetch URLs can't unsubscribe someone by accident); mail clients use the
 * one-click POST endpoint in the List-Unsubscribe header instead.
 */
export default async function UnsubscribePage({ params }: PageProps<"/u/[token]">) {
  const { token } = await params;
  const svc = createSupabaseServiceClient();
  if (!svc) notFound();
  const info = await lookupUnsubscribe(svc, token);
  if (!info) notFound();
  return (
    <main className="flex min-h-dvh items-center justify-center bg-paper px-4">
      <div className="w-full max-w-md rounded-card border border-line bg-surface p-6">
        {info.unsubscribed ? (
          <>
            <CheckCircle2 className="size-8 text-approve-fg" aria-hidden />
            <h1 className="mt-3 font-display text-2xl">You&apos;re unsubscribed</h1>
            <p className="mt-2 text-muted">
              {info.orgName} won&apos;t send you marketing emails any more. You may still hear from
              them about something you&apos;ve asked for.
            </p>
          </>
        ) : (
          <>
            <h1 className="font-display text-2xl">Unsubscribe from {info.orgName}?</h1>
            <p className="mt-2 text-muted">
              You&apos;ll stop getting their marketing emails straight away.
            </p>
            <form action={confirm.bind(null, token)} className="mt-5">
              <Button type="submit">Unsubscribe</Button>
            </form>
          </>
        )}
      </div>
    </main>
  );
}
