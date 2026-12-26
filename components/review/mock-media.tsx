"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { changeMockMedia, approveReviewedMockMedia } from "@/app/(app)/[org]/_actions/mock-media";
import { generatePersonalBrandImage } from "@/app/(app)/[org]/_actions/image-pilot";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useToast } from "@/components/ui/toast";
import { isMockChannel, mockPostText } from "@/lib/publishing/mock-shared";
import { isMockMediaRef } from "@/lib/publishing/mock-media-ref";
import type { DraftDetailData } from "./draft-detail";

export function MockMediaPreview({
  slug,
  draft,
  onReady,
}: {
  slug: string;
  draft: DraftDetailData;
  onReady?: (ready: boolean) => void;
}) {
  const ref = draft.metadata.mock_media;
  if (ref === undefined) return null;
  if (!isMockMediaRef(ref))
    return <p role="alert">Invalid mock image reference. Replace or remove it before approval.</p>;
  const src = `/api/mock-media/${encodeURIComponent(slug)}/${draft.id}/${ref.id}/${ref.digest}`;
  return (
    <figure className="rounded-card border border-line p-2">
      {/* eslint-disable-next-line @next/next/no-img-element -- Private authenticated image endpoint; no optimizer/cache. */}
      <img
        key={src}
        ref={(element) => {
          // A local image may finish loading before React hydrates on a full reload.
          // Only acknowledge that exact decoded image; a broken/unfinished one stays blocked.
          if (element?.complete) onReady?.(element.naturalWidth > 0 && element.naturalHeight > 0);
        }}
        src={src}
        alt={ref.alt}
        width={ref.width}
        height={ref.height}
        className="mx-auto max-h-72 w-auto max-w-full object-contain"
        onLoad={() => onReady?.(true)}
        onError={() => onReady?.(false)}
      />
      <figcaption className="mt-1 text-sm break-words">Alt text: {ref.alt}</figcaption>
    </figure>
  );
}

export function MockMediaEditor({
  slug,
  draft,
  canEdit,
  canDecide,
  unsaved = false,
}: {
  slug: string;
  draft: DraftDetailData;
  canEdit: boolean;
  canDecide: boolean;
  unsaved?: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = React.useState(false);
  const [ready, setReady] = React.useState(false);
  const [confirmed, setConfirmed] = React.useState(false);
  const reviewedKey = JSON.stringify([draft.updated_at, draft.metadata.mock_media, unsaved]);
  const [confirmationKey, setConfirmationKey] = React.useState<string | null>(null);
  if (draft.type !== "social_post" || !isMockChannel(draft.channel)) return null;
  const editable =
    canEdit && ["pending", "partial", "rejected", "approved", "scheduled"].includes(draft.status);
  async function submit(data: FormData) {
    if (busy) return;
    setBusy(true);
    data.set("draft", draft.id);
    data.set("updated", draft.updated_at);
    try {
      const result = await changeMockMedia(slug, data);
      toast.show({ message: result.message, tone: result.ok ? "neutral" : "danger" });
      if (result.ok) router.refresh();
    } catch {
      toast.show({ message: "Could not update the local image.", tone: "danger" });
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      aria-label="Mock media asset"
      className="flex min-w-0 flex-col gap-2 rounded-card border border-line p-3"
    >
      <h3 className="font-medium">Mock image</h3>
      <p className="text-sm text-muted">
        Local mock only. Upload a client-approved image; modifying it requires fresh approval.
      </p>
      <MockMediaPreview
        slug={slug}
        draft={draft}
        onReady={(loaded) => {
          setReady(loaded);
          if (!loaded) setConfirmed(false);
        }}
      />
      {canDecide &&
      ["pending", "partial"].includes(draft.status) &&
      draft.metadata.mock_media !== undefined ? (
        <div className="flex flex-col gap-2">
          {draft.title ? <p className="font-medium break-words">{draft.title}</p> : null}
          <p
            aria-label="Exact draft text for media approval"
            className="max-h-48 overflow-auto rounded-card border border-line p-2 text-sm break-words whitespace-pre-wrap"
          >
            {mockPostText(draft.body, draft.metadata.hashtags)}
          </p>
          {unsaved ? (
            <p role="alert">Save or discard unsaved text edits before approving this image.</p>
          ) : null}
          <label className="flex gap-2 text-sm">
            <input
              type="checkbox"
              disabled={!ready || busy || unsaved}
              checked={confirmed && confirmationKey === reviewedKey}
              onChange={(e) => {
                setConfirmed(e.target.checked);
                setConfirmationKey(reviewedKey);
              }}
            />
            I reviewed this exact draft, image and alt text.
          </label>
          <Button
            type="button"
            disabled={!ready || !confirmed || busy || unsaved || confirmationKey !== reviewedKey}
            variant="approve"
            onClick={async () => {
              setBusy(true);
              try {
                const r = await approveReviewedMockMedia(slug, {
                  draft: draft.id,
                  updated: draft.updated_at,
                  title: draft.title,
                  body: draft.body,
                  metadata: draft.metadata,
                  confirmed: true,
                });
                toast.show({ message: r.message, tone: r.ok ? "neutral" : "danger" });
                if (r.ok) router.refresh();
              } catch {
                toast.show({ message: "Could not approve the image.", tone: "danger" });
              } finally {
                setBusy(false);
              }
            }}
          >
            Approve reviewed image &amp; draft
          </Button>
        </div>
      ) : null}
      {editable &&
      slug === "joshua-adoghe-personal-brand" &&
      draft.channel === "linkedin" &&
      ["pending", "partial", "rejected"].includes(draft.status) ? (
        <form
          className="flex flex-col gap-2 rounded-card border border-line p-3"
          onSubmit={async (event) => {
            event.preventDefault();
            if (busy || unsaved) return;
            const data = new FormData(event.currentTarget);
            setBusy(true);
            try {
              const r = await generatePersonalBrandImage(slug, {
                draft: draft.id,
                updated: draft.updated_at,
                direction: data.get("direction"),
                alt: data.get("pilot-alt"),
                consent: data.get("pilot-consent") === "yes",
                provider: "cloudflare",
              });
              toast.show({ message: r.message, tone: r.ok ? "neutral" : "danger" });
              if (r.ok) router.refresh();
            } catch {
              toast.show({ message: "Could not complete the image trial.", tone: "danger" });
            } finally {
              setBusy(false);
            }
          }}
        >
          <h3 className="font-medium">AI image generation · Cloudflare Free pilot</h3>
          <p className="text-sm text-muted">
            Uses your reviewed draft and public brand description. One generation at most, within
            the verified free account allowance. No automatic retry, provider switch or posting.
          </p>
          <label className="text-sm">
            Visual direction
            <Input
              name="direction"
              required
              maxLength={300}
              defaultValue="Minimal navy and teal editorial graphic, showing a human approval checkpoint before an automated marketing workflow."
              disabled={busy || unsaved}
            />
          </label>
          <label className="text-sm">
            Draft alt text (verify after generation)
            <Input
              name="pilot-alt"
              required
              maxLength={500}
              defaultValue="Illustration of a human approval checkpoint in an automated marketing workflow."
              disabled={busy || unsaved}
            />
          </label>
          <label className="flex gap-2 text-sm">
            <input
              type="checkbox"
              name="pilot-consent"
              value="yes"
              required
              disabled={busy || unsaved}
            />
            Send this draft and public brand description to Cloudflare Workers AI (FLUX.2 Klein 4B)
            for one free-tier trial.
          </label>
          <Button type="submit" disabled={busy || unsaved} variant="outline">
            Generate AI image
          </Button>
        </form>
      ) : null}
      {editable ? (
        <form
          className="flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void submit(new FormData(e.currentTarget));
          }}
        >
          <label className="text-sm">
            PNG or JPEG (up to 512 KB)
            <Input
              type="file"
              name="file"
              accept="image/png,image/jpeg"
              required
              disabled={busy || unsaved}
            />
          </label>
          <label className="text-sm">
            Alt text
            <Input name="alt" maxLength={500} required disabled={busy || unsaved} />
          </label>
          <label className="flex gap-2 text-sm">
            <input type="checkbox" name="rights" value="yes" required disabled={busy || unsaved} />I
            have permission to use this image.
          </label>
          <Button disabled={busy || unsaved} type="submit" variant="outline">
            Attach or replace image
          </Button>
        </form>
      ) : null}
      {editable && draft.metadata.mock_media !== undefined ? (
        <Button
          disabled={busy || unsaved}
          type="button"
          variant="outline"
          onClick={() => {
            const data = new FormData();
            data.set("remove", "true");
            void submit(data);
          }}
        >
          Remove image and return to review
        </Button>
      ) : null}
    </section>
  );
}
