"use client";

import { useActionState, useState, useTransition } from "react";
import { Trash2 } from "lucide-react";

import {
  addLeadNote,
  deleteLead,
  setLeadStatus,
  type LeadActionState,
} from "@/app/(app)/[org]/_actions/leads";
import { Button } from "@/components/ui/button";
import { STATUS_LABELS } from "@/lib/leads/labels";
import { Textarea } from "@/components/ui/input";
import { Dialog, DialogClose, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";

const selectClass =
  "h-11 w-full rounded-input border border-line bg-surface px-3 text-base text-ink disabled:opacity-50";

export function StatusSelect({
  slug,
  id,
  status,
  disabled,
}: {
  slug: string;
  id: string;
  status: keyof typeof STATUS_LABELS;
  disabled?: boolean;
}) {
  const [value, setValue] = useState(status);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor="lead-status">Status</Label>
      <select
        id="lead-status"
        className={selectClass}
        value={value}
        disabled={disabled || pending}
        onChange={(e) => {
          const next = e.target.value as keyof typeof STATUS_LABELS;
          setValue(next);
          start(async () => {
            const r = await setLeadStatus(slug, id, next);
            setMessage(r.ok ? null : (r.message ?? "Couldn't update."));
            if (!r.ok) setValue(status);
          });
        }}
      >
        {Object.entries(STATUS_LABELS).map(([v, label]) => (
          <option key={v} value={v}>
            {label}
          </option>
        ))}
      </select>
      {message ? (
        <p role="alert" className="text-sm text-danger-fg">
          {message}
        </p>
      ) : null}
    </div>
  );
}

export function NoteForm({ slug, id }: { slug: string; id: string }) {
  const [state, action, pending] = useActionState<LeadActionState, FormData>(
    addLeadNote.bind(null, slug, id),
    {},
  );
  return (
    <form action={action} className="flex flex-col gap-2">
      <Label htmlFor="lead-note">Add a note</Label>
      <Textarea
        id="lead-note"
        name="note"
        rows={2}
        placeholder="e.g. Called on Tuesday, wants a quote by Friday"
        aria-invalid={!!state.errors?.note || undefined}
      />
      {state.errors?.note ? <p className="text-sm text-danger-fg">{state.errors.note}</p> : null}
      <Button type="submit" size="sm" variant="outline" loading={pending} className="self-start">
        Save note
      </Button>
    </form>
  );
}

export function DeleteLeadButton({ slug, id, name }: { slug: string; id: string; name: string }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="ghost" size="sm" className="text-danger-fg">
          <Trash2 /> Delete lead
        </Button>
      </DialogTrigger>
      <DialogContent
        title={`Delete ${name}?`}
        description="This permanently removes their details, consent record and timeline. Use this when someone asks you to erase their data."
      >
        <div className="flex flex-wrap gap-2">
          <Button
            variant="danger"
            loading={pending}
            onClick={() =>
              start(async () => {
                const r = await deleteLead(slug, id);
                if (r && !r.ok) setError(r.message ?? "Couldn't delete.");
              })
            }
          >
            {pending ? "Deleting…" : "Delete permanently"}
          </Button>
          <DialogClose asChild>
            <Button variant="outline">Cancel</Button>
          </DialogClose>
        </div>
        {error ? (
          <p role="alert" className="mt-3 text-sm text-danger-fg">
            {error}
          </p>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
