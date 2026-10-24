"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { FileUp, Plus } from "lucide-react";

import {
  addLead,
  getImportStatus,
  requestImportUpload,
  startImport,
  type LeadActionState,
} from "@/app/(app)/[org]/_actions/leads";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { Dialog, DialogContent, DialogTrigger, Label } from "@/components/ui/primitives";
import { createSupabaseBrowserClient } from "@/lib/db/browser";

function FieldError({ id, message }: { id: string; message?: string }) {
  return message ? (
    <p id={id} className="text-sm text-danger-fg">
      {message}
    </p>
  ) : null;
}

export function AddLeadDialog({ slug }: { slug: string }) {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const [state, action, pending] = useActionState<LeadActionState, FormData>(async (prev, data) => {
    const result = await addLead(slug, prev, data);
    if (result.ok && result.id) {
      setOpen(false);
      router.push(`/${slug}/leads/${result.id}`);
    }
    return result;
  }, {});
  const input = (name: string, label: string, props: React.ComponentProps<"input"> = {}) => (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={`add-${name}`}>{label}</Label>
      <Input
        id={`add-${name}`}
        name={name}
        aria-invalid={!!state.errors?.[name] || undefined}
        aria-describedby={state.errors?.[name] ? `add-${name}-err` : undefined}
        {...props}
      />
      <FieldError id={`add-${name}-err`} message={state.errors?.[name]} />
    </div>
  );
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline">
          <Plus /> Add lead
        </Button>
      </DialogTrigger>
      <DialogContent
        title="Add a lead"
        description="Someone you met or spoke to. They won't get marketing emails unless they've agreed to them through your form."
      >
        <form action={action} className="flex flex-col gap-4">
          {input("name", "Name", { autoComplete: "off", required: true })}
          {input("email", "Email", { type: "email", autoComplete: "off" })}
          {input("phone", "Phone or WhatsApp", { type: "tel", autoComplete: "off" })}
          {input("company", "Company (optional)", { autoComplete: "off" })}
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="add-notes">Notes (optional)</Label>
            <Textarea id="add-notes" name="notes" rows={3} />
          </div>
          {state.message ? (
            <p role={state.ok ? "status" : "alert"} className="text-sm text-danger-fg">
              {state.message}
            </p>
          ) : null}
          <Button type="submit" disabled={pending} className="self-start">
            {pending ? "Adding…" : "Add lead"}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

type ImportPhase =
  | { kind: "idle" }
  | { kind: "working"; message: string }
  | { kind: "done"; message: string }
  | { kind: "error"; message: string };

export function ImportDialog({ slug }: { slug: string }) {
  const [open, setOpen] = useState(false);
  const [phase, setPhase] = useState<ImportPhase>({ kind: "idle" });
  const [consent, setConsent] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const router = useRouter();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);

  async function poll(jobId: string, tries = 0) {
    const job = await getImportStatus(slug, jobId);
    if (job?.status === "succeeded") {
      const r = (job.result ?? {}) as {
        created?: number;
        updated?: number;
        limited?: number;
        skipped?: number;
        errors?: string[];
      };
      if (r.errors?.length) return setPhase({ kind: "error", message: r.errors[0]! });
      const parts = [
        `Added ${r.created ?? 0}`,
        r.updated ? `updated ${r.updated} you already had` : null,
        r.skipped ? `skipped ${r.skipped} with no email or phone` : null,
        r.limited ? `${r.limited} didn't fit in your plan's contact limit` : null,
      ].filter(Boolean);
      setPhase({ kind: "done", message: `${parts.join(", ")}.` });
      router.refresh();
      return;
    }
    if (job?.status === "failed")
      return setPhase({
        kind: "error",
        message: job.error || "The import didn't work. Please try again.",
      });
    if (tries > 90)
      return setPhase({
        kind: "error",
        message: "This is taking longer than expected. Check back in a minute.",
      });
    timer.current = setTimeout(() => void poll(jobId, tries + 1), 1000);
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    const file = fileRef.current?.files?.[0];
    if (!file) return setPhase({ kind: "error", message: "Choose a CSV file first." });
    setPhase({ kind: "working", message: "Uploading…" });
    const start = await requestImportUpload(slug, { filename: file.name, size: file.size });
    if (!start.ok || !start.path || !start.token)
      return setPhase({ kind: "error", message: start.message ?? "We couldn't start the upload." });
    const supabase = createSupabaseBrowserClient();
    if (!supabase)
      return setPhase({ kind: "error", message: "Uploads aren't available on this server." });
    const { error } = await supabase.storage
      .from("lead-imports")
      .uploadToSignedUrl(start.path, start.token, file, { contentType: "text/csv" });
    if (error)
      return setPhase({ kind: "error", message: "The upload didn't finish. Please try again." });
    setPhase({ kind: "working", message: "Importing…" });
    const job = await startImport(slug, { path: start.path, consentConfirmed: consent });
    if (!job.ok || !job.id)
      return setPhase({ kind: "error", message: job.message ?? "We couldn't start the import." });
    void poll(job.id);
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setPhase({ kind: "idle" });
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline">
          <FileUp /> Import CSV
        </Button>
      </DialogTrigger>
      <DialogContent
        title="Import leads from a CSV"
        description="Use a header row such as name, email, phone, company, notes. People already in your leads are updated, not duplicated."
      >
        <form onSubmit={onSubmit} className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="import-file">CSV file (up to 5 MB)</Label>
            <input
              ref={fileRef}
              id="import-file"
              type="file"
              accept=".csv,text/csv"
              className="text-sm file:mr-3 file:h-11 file:rounded-input file:border file:border-line file:bg-surface file:px-4"
            />
          </div>
          <label className="flex items-start gap-3 text-sm">
            <input
              type="checkbox"
              className="mt-0.5 size-5 shrink-0 accent-primary"
              checked={consent}
              onChange={(e) => setConsent(e.target.checked)}
            />
            <span>
              Everyone on this list agreed to receive marketing emails from my business.
              <span className="block text-muted">
                Leave this unticked if you&apos;re not sure. You can still contact them one to one,
                but they won&apos;t be included in email campaigns.
              </span>
            </span>
          </label>
          {phase.kind !== "idle" ? (
            <p
              role={phase.kind === "error" ? "alert" : "status"}
              className={
                phase.kind === "error"
                  ? "text-sm text-danger-fg"
                  : phase.kind === "done"
                    ? "text-sm text-approve-fg"
                    : "text-sm text-muted"
              }
            >
              {phase.message}
            </p>
          ) : null}
          <Button type="submit" disabled={phase.kind === "working"} className="self-start">
            {phase.kind === "working" ? "Working…" : "Import"}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
