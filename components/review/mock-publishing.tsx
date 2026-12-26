"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  approveAndScheduleMock,
  cancelMockDelivery,
} from "@/app/(app)/[org]/_actions/mock-publishing";
import { CHANNEL_LABELS, type Channel } from "@/lib/ai/output-types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/components/ui/toast";
import { MockMediaPreview } from "./mock-media";
import type { DraftDetailData } from "./draft-detail";
import { isMockChannel, mockPostText, utcScheduleInput } from "@/lib/publishing/mock-shared";

// Prevent interaction with server-rendered controls before React attaches their handlers.
const subscribeHydration = () => () => {};
const clientHydrated = () => true;
const serverHydrated = () => false;

const formatUtc = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
});

export type MockCalendarItem = {
  id: string;
  draft_id: string;
  draft_label: string | null;
  channel: string;
  scheduled_for: string;
  status: string;
  receipt: string | null;
  delivered_at: string | null;
  blocked_reason: string | null;
};

const labels: Record<string, string> = {
  queued: "Queued (mock)",
  delivered_mock: "Simulated delivery",
  blocked: "Blocked",
  cancelled: "Cancelled",
};

const blockerLabels: Record<string, string> = {
  approval_changed: "The draft or approval changed. Review it before scheduling again.",
  permission_changed: "An approver no longer has access.",
  org_inactive: "The business or its plan no longer permits mock publishing.",
  brand_inactive: "The draft’s brand is no longer active.",
};

export function MockPublishForm({ slug, draft }: { slug: string; draft: DraftDetailData }) {
  const router = useRouter();
  const toast = useToast();
  const [when, setWhen] = React.useState("");
  const hydrated = React.useSyncExternalStore(subscribeHydration, clientHydrated, serverHydrated);
  const [confirmationKey, setConfirmationKey] = React.useState<string | null>(null);
  const [pending, setPending] = React.useState(false);
  const at = utcScheduleInput(when);
  const [loadedMedia, setLoadedMedia] = React.useState<string | null>(null);
  const mediaKey = JSON.stringify(draft.metadata.mock_media ?? null);
  const ready = draft.metadata.mock_media === undefined || loadedMedia === mediaKey;
  const approvalKey = JSON.stringify([
    slug,
    draft.id,
    draft.updated_at,
    draft.channel,
    draft.title,
    draft.body,
    draft.metadata,
    at,
  ]);
  const confirmed = confirmationKey === approvalKey;
  const setMediaReady = (loaded: boolean) => {
    setLoadedMedia(loaded ? mediaKey : null);
    if (!loaded) setConfirmationKey(null);
  };

  if (
    !isMockChannel(draft.channel) ||
    draft.type !== "social_post" ||
    !["approved", "scheduled"].includes(draft.status)
  )
    return null;
  const destination = CHANNEL_LABELS[draft.channel];

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!hydrated || !at || !confirmed || pending || !ready) return;
    setPending(true);
    try {
      const r = await approveAndScheduleMock(slug, {
        draftId: draft.id,
        channel: draft.channel,
        title: draft.title,
        body: draft.body,
        metadata: draft.metadata,
        expectedUpdatedAt: draft.updated_at,
        scheduledFor: at,
        confirmed: true,
      });
      toast.show({ message: r.message, tone: r.ok ? "neutral" : "danger" });
      if (r.ok) {
        setConfirmationKey(null);
        setWhen("");
        router.refresh();
      }
    } catch {
      toast.show({ message: "Couldn't schedule. Refresh and try again.", tone: "danger" });
    } finally {
      setPending(false);
    }
  }

  return (
    <form
      aria-label="Mock publishing confirmation"
      onSubmit={submit}
      className="flex min-w-0 flex-col gap-3 rounded-card border border-line bg-surface p-3"
    >
      <h3 className="font-medium">Test the publishing engine</h3>
      <p className="text-sm text-muted">
        Simulation only. No account connected and no real content will be posted.
      </p>
      <p className="text-sm">
        Destination: <strong>Mock {destination} account</strong>
      </p>
      {draft.title ? <p className="font-medium break-words">{draft.title}</p> : null}
      <p
        className="max-h-48 overflow-auto rounded-card border border-line p-2 text-sm break-words whitespace-pre-wrap"
        aria-label="Exact text for simulated delivery"
      >
        {mockPostText(draft.body, draft.metadata.hashtags)}
      </p>
      <MockMediaPreview slug={slug} draft={draft} onReady={setMediaReady} />
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="mock-publish-time">Schedule time (UTC)</Label>
        <Input
          id="mock-publish-time"
          type="datetime-local"
          required
          value={when}
          disabled={!hydrated || pending}
          onChange={(e) => {
            setWhen(e.target.value);
            setConfirmationKey(null);
          }}
        />
        {at ? (
          <p className="text-sm text-muted">Delivery time: {formatUtc.format(new Date(at))} UTC</p>
        ) : null}
      </div>
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          className="mt-1 size-4 shrink-0"
          checked={confirmed}
          required
          disabled={!hydrated || pending || !ready}
          onChange={(e) => setConfirmationKey(e.target.checked ? approvalKey : null)}
        />
        I approve this exact text, attached image and alt text (if any), mock destination and UTC
        schedule for simulation.
      </label>
      <Button
        type="submit"
        variant="approve"
        disabled={!hydrated || !at || !confirmed || pending || !ready}
      >
        {pending ? "Scheduling…" : "Approve & schedule mock delivery"}
      </Button>
    </form>
  );
}

/** Keep normal Review status and manual reminders untouched; simulation records
 * have a separate timeline and can never imply a real post or analytics result. */
export function MockPublishingCalendar({
  slug,
  jobs,
  error,
}: {
  slug: string;
  jobs: MockCalendarItem[];
  error: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const [pending, setPending] = React.useState<string | null>(null);
  async function cancel(id: string) {
    if (pending) return;
    setPending(id);
    try {
      const r = await cancelMockDelivery(slug, id);
      toast.show({ message: r.message, tone: r.ok ? "neutral" : "danger" });
      router.refresh();
    } catch {
      toast.show({ message: "Couldn't cancel. Refresh and try again.", tone: "danger" });
    } finally {
      setPending(null);
    }
  }
  return (
    <section
      aria-labelledby="mock-calendar-title"
      className="mb-4 min-w-0 rounded-card border border-line p-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="mock-calendar-title" className="font-medium">
          Mock publishing schedule
        </h2>
        <Button type="button" variant="outline" onClick={() => router.refresh()}>
          Refresh
        </Button>
      </div>
      <p className="mt-1 text-sm text-muted">
        Local test deliveries only, shown in UTC. These are not social posts.
      </p>
      {error ? (
        <p role="alert" className="mt-2 text-sm">
          Couldn’t load the mock schedule. Check your local migration.
        </p>
      ) : !jobs.length ? (
        <p className="mt-2 text-sm text-muted">No mock deliveries scheduled.</p>
      ) : (
        <ul className="mt-2 grid gap-2">
          {jobs.map((job) => (
            <li key={job.id} className="min-w-0 rounded-card border border-line p-2 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  Mock {CHANNEL_LABELS[job.channel as Channel] ?? job.channel} ·{" "}
                  {formatUtc.format(new Date(job.scheduled_for))} UTC
                </span>
                <Badge tone={job.status === "blocked" ? "danger" : "outline"}>
                  {labels[job.status] ?? "Unknown"}
                </Badge>
              </div>
              <p className="mt-1 font-medium break-words">
                {job.draft_label ?? `Draft ${job.draft_id.slice(0, 8)}`}
              </p>
              <Link
                href={`/${slug}/review?status=all&d=${job.draft_id}`}
                className="text-primary underline"
              >
                Open draft
              </Link>
              {job.receipt ? (
                <p className="mt-1 text-xs break-all text-muted">
                  Simulation receipt: {job.receipt}
                </p>
              ) : null}
              {job.delivered_at ? (
                <p className="text-xs text-muted">
                  Resolved: {formatUtc.format(new Date(job.delivered_at))} UTC
                </p>
              ) : null}
              {job.blocked_reason ? (
                <p className="text-sm">
                  {blockerLabels[job.blocked_reason] ?? "Delivery blocked."}
                </p>
              ) : null}
              {job.status === "queued" ? (
                <Button
                  type="button"
                  variant="outline"
                  disabled={pending !== null}
                  className="mt-2"
                  onClick={() => cancel(job.id)}
                >
                  {pending === job.id ? "Cancelling…" : "Cancel mock delivery"}
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {jobs.filter((job) => job.status === "queued").length === 50 ||
      jobs.filter((job) => job.status !== "queued").length === 20 ? (
        <p className="mt-2 text-xs text-muted">Showing up to 50 queued and 20 recent deliveries.</p>
      ) : null}
    </section>
  );
}
