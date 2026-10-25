"use client";

import { useActionState, useState, useTransition } from "react";
import Link from "next/link";
import { AlertTriangle, Pause, Play, Plus, Trash2 } from "lucide-react";

import {
  activateCampaign,
  addStep,
  createCampaign,
  deleteCampaign,
  enrollLead,
  pauseCampaign,
  removeStep,
  setStepDelay,
  updateCampaign,
  type CampaignActionState,
} from "@/app/(app)/[org]/_actions/campaigns";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { DELAY_OPTIONS } from "@/lib/campaigns/labels";
import type { Audience } from "@/lib/campaigns/rules";

const BAND_OPTIONS = [
  { value: "hot", label: "Hot" },
  { value: "warm", label: "Warm" },
  { value: "cold", label: "Cold" },
];
const STATUS_OPTIONS = [
  { value: "new", label: "New" },
  { value: "contacted", label: "Contacted" },
  { value: "qualified", label: "Qualified" },
  { value: "customer", label: "Customer" },
  { value: "lost", label: "Lost" },
];
const SOURCE_OPTIONS = [
  { value: "form", label: "Filled in a form" },
  { value: "manual", label: "Added by your team" },
  { value: "import", label: "Imported" },
];

function CheckGroup({
  legend,
  name,
  options,
  selected,
}: {
  legend: string;
  name: string;
  options: { value: string; label: string }[];
  selected: string[];
}) {
  return (
    <fieldset>
      <legend className="mb-2 text-sm font-medium">{legend}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map((o) => (
          <label
            key={o.value}
            className="flex h-11 cursor-pointer items-center gap-2 rounded-input border border-line bg-surface px-3 text-sm has-[:checked]:border-primary has-[:checked]:bg-primary-tint"
          >
            <input
              type="checkbox"
              name={name}
              value={o.value}
              defaultChecked={selected.includes(o.value)}
              className="accent-primary"
            />
            {o.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function CampaignDetailsForm({
  slug,
  campaignId,
  initial,
  forms,
  disabled,
}: {
  slug: string;
  campaignId: string | null;
  initial: { name: string; goal: string; aiFooter: boolean; audience: Audience };
  forms: { id: string; title: string }[];
  disabled?: boolean;
}) {
  const [state, action, pending] = useActionState<CampaignActionState, FormData>(
    campaignId ? updateCampaign.bind(null, slug, campaignId) : createCampaign.bind(null, slug),
    {},
  );
  return (
    <form action={action} className="flex flex-col gap-5">
      <fieldset disabled={disabled} className="flex flex-col gap-5">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="c-name">Campaign name</Label>
          <Input
            id="c-name"
            name="name"
            defaultValue={initial.name}
            placeholder="e.g. Welcome new enquiries"
            required
          />
          {state.errors?.name ? (
            <p className="text-sm text-danger-fg">{state.errors.name}</p>
          ) : null}
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="c-goal">What should it achieve? (optional)</Label>
          <Textarea
            id="c-goal"
            name="goal"
            rows={2}
            defaultValue={initial.goal}
            placeholder="e.g. Turn new enquiries into booked calls"
          />
        </div>
        <div className="flex flex-col gap-4 rounded-card border border-line p-4">
          <p className="font-medium">Who gets it</p>
          <p className="-mt-3 text-sm text-muted">
            Leave everything unticked to include all your leads. Only people who agreed to marketing
            emails are ever emailed.
          </p>
          <CheckGroup
            legend="Score"
            name="bands"
            options={BAND_OPTIONS}
            selected={initial.audience.bands}
          />
          <CheckGroup
            legend="Status"
            name="statuses"
            options={STATUS_OPTIONS}
            selected={initial.audience.statuses}
          />
          <CheckGroup
            legend="How they found you"
            name="sources"
            options={SOURCE_OPTIONS}
            selected={initial.audience.sources}
          />
          {forms.length ? (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="c-form">From one form only (optional)</Label>
              <select
                id="c-form"
                name="formId"
                defaultValue={initial.audience.formId ?? ""}
                className="h-11 rounded-input border border-line bg-surface px-3"
              >
                <option value="">Any form</option>
                {forms.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.title}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
        </div>
        <label className="flex items-center justify-between gap-4">
          <span>
            <span className="font-medium">Add “Drafted with AI, reviewed by a human”</span>
            <span className="block text-sm text-muted">
              A short line in the email footer. Off by default.
            </span>
          </span>
          <Switch name="aiFooter" defaultChecked={initial.aiFooter} />
        </label>
      </fieldset>
      {state.message ? (
        <p
          role={state.ok ? "status" : "alert"}
          className={state.ok ? "text-sm text-approve-fg" : "text-sm text-danger-fg"}
        >
          {state.message}
        </p>
      ) : null}
      {!disabled ? (
        <Button type="submit" loading={pending} className="self-start">
          {pending ? "Saving…" : campaignId ? "Save details" : "Create campaign"}
        </Button>
      ) : null}
    </form>
  );
}

const selectClass = "h-11 rounded-input border border-line bg-surface px-3 text-sm";

export function StepControls({
  slug,
  campaignId,
  stepId,
  position,
  delayHours,
  editable,
}: {
  slug: string;
  campaignId: string;
  stepId: string;
  position: number;
  delayHours: number;
  editable: boolean;
}) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="flex flex-wrap items-center gap-2">
      {position > 1 && !editable ? (
        <span className="text-sm text-muted">
          {DELAY_OPTIONS.find((d) => d.hours === delayHours)?.label ?? `${delayHours} hours later`}
        </span>
      ) : position > 1 ? (
        <>
          <label className="sr-only" htmlFor={`delay-${stepId}`}>
            When to send email {position}
          </label>
          <select
            id={`delay-${stepId}`}
            className={selectClass}
            defaultValue={String(delayHours)}
            disabled={!editable || pending}
            onChange={(e) =>
              start(async () => {
                const r = await setStepDelay(slug, campaignId, stepId, Number(e.target.value));
                setError(r.ok ? null : (r.message ?? "Couldn't save."));
              })
            }
          >
            {DELAY_OPTIONS.filter((d) => d.hours > 0).map((d) => (
              <option key={d.hours} value={d.hours}>
                {d.label}
              </option>
            ))}
          </select>
        </>
      ) : (
        <span className="text-sm text-muted">Sent when the campaign starts</span>
      )}
      {editable ? (
        <Button
          variant="ghost"
          size="sm"
          aria-label={`Remove email ${position}`}
          loading={pending}
          onClick={() =>
            start(async () => {
              const r = await removeStep(slug, campaignId, stepId);
              setError(r.ok ? null : (r.message ?? "Couldn't remove."));
            })
          }
        >
          <Trash2 /> Remove
        </Button>
      ) : null}
      {error ? (
        <p role="alert" className="w-full text-sm text-danger-fg">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function AddStepForm({
  slug,
  campaignId,
  drafts,
  isFirst,
}: {
  slug: string;
  campaignId: string;
  drafts: { id: string; title: string; status: string }[];
  isFirst: boolean;
}) {
  const [draftId, setDraftId] = useState(drafts[0]?.id ?? "");
  const [delay, setDelay] = useState(isFirst ? 0 : 72);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="flex flex-col gap-3 rounded-card border border-dashed border-line p-4">
      <p className="font-medium">Add an email</p>
      {drafts.length ? (
        <div className="flex flex-col gap-2 sm:flex-row">
          <label className="sr-only" htmlFor="add-draft">
            Email draft
          </label>
          <select
            id="add-draft"
            className={`${selectClass} sm:flex-1`}
            value={draftId}
            onChange={(e) => setDraftId(e.target.value)}
          >
            {drafts.map((d) => (
              <option key={d.id} value={d.id}>
                {d.title} {d.status === "approved" ? "" : "(needs approval)"}
              </option>
            ))}
          </select>
          {!isFirst ? (
            <>
              <label className="sr-only" htmlFor="add-delay">
                When to send it
              </label>
              <select
                id="add-delay"
                className={selectClass}
                value={delay}
                onChange={(e) => setDelay(Number(e.target.value))}
              >
                {DELAY_OPTIONS.filter((d) => d.hours > 0).map((d) => (
                  <option key={d.hours} value={d.hours}>
                    {d.label}
                  </option>
                ))}
              </select>
            </>
          ) : null}
          <Button
            variant="outline"
            disabled={!draftId}
            loading={pending}
            onClick={() =>
              start(async () => {
                const r = await addStep(slug, campaignId, draftId, delay);
                setError(r.ok ? null : (r.message ?? "Couldn't add."));
              })
            }
          >
            <Plus /> Add
          </Button>
        </div>
      ) : (
        <p className="text-sm text-muted">You don&apos;t have any email drafts yet.</p>
      )}
      <p className="text-sm text-muted">
        Need a new one?{" "}
        <Link
          href={`/${slug}/create?template=${isFirst ? "any-welcome-email" : "any-followup-email"}`}
          className="text-primary-fg underline"
        >
          Write an email with AI
        </Link>
        . It goes to Review for your approval, then appears here.
      </p>
      {error ? (
        <p role="alert" className="text-sm text-danger-fg">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function CampaignActions({
  slug,
  campaignId,
  status,
  blockers,
}: {
  slug: string;
  campaignId: string;
  status: string;
  blockers: string[];
}) {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<CampaignActionState | null>(null);
  const shown = result?.blockers ?? blockers;
  return (
    <div className="flex flex-col gap-4">
      {status !== "active" && status !== "completed" && shown.length ? (
        <div className="rounded-card border border-amber/40 bg-amber-tint p-4">
          <p className="flex items-center gap-2 font-medium">
            <AlertTriangle className="size-4" aria-hidden /> Before this can go live
          </p>
          <ul className="mt-2 flex list-disc flex-col gap-1 pl-5 text-sm">
            {shown.map((b) => (
              <li key={b}>{b}</li>
            ))}
          </ul>
        </div>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {status === "active" ? (
          <Button
            variant="outline"
            loading={pending}
            onClick={() => start(async () => setResult(await pauseCampaign(slug, campaignId)))}
          >
            <Pause /> Pause sending
          </Button>
        ) : status !== "completed" ? (
          <Button
            disabled={shown.length > 0}
            loading={pending}
            onClick={() => start(async () => setResult(await activateCampaign(slug, campaignId)))}
          >
            <Play /> {status === "paused" ? "Resume campaign" : "Start campaign"}
          </Button>
        ) : null}
        {status === "draft" ? (
          <Button
            variant="ghost"
            className="text-danger-fg"
            loading={pending}
            onClick={() =>
              start(async () => setResult((await deleteCampaign(slug, campaignId)) ?? null))
            }
          >
            <Trash2 /> Delete
          </Button>
        ) : null}
      </div>
      {result?.message ? (
        <p
          role={result.ok ? "status" : "alert"}
          className={result.ok ? "text-sm text-approve-fg" : "text-sm text-danger-fg"}
        >
          {result.message}
        </p>
      ) : null}
    </div>
  );
}

export function EnrollLeadControl({
  slug,
  leadId,
  campaigns,
}: {
  slug: string;
  leadId: string;
  campaigns: { id: string; name: string }[];
}) {
  const [id, setId] = useState(campaigns[0]?.id ?? "");
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<CampaignActionState | null>(null);
  if (!campaigns.length) return null;
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor="enroll-campaign">Add to a live campaign</Label>
      <div className="flex gap-2">
        <select
          id="enroll-campaign"
          className={`${selectClass} flex-1`}
          value={id}
          onChange={(e) => setId(e.target.value)}
        >
          {campaigns.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <Button
          variant="outline"
          loading={pending}
          onClick={() => start(async () => setMsg(await enrollLead(slug, id, leadId)))}
        >
          Add
        </Button>
      </div>
      {msg?.message ? (
        <p
          role={msg.ok ? "status" : "alert"}
          className={msg.ok ? "text-sm text-approve-fg" : "text-sm text-danger-fg"}
        >
          {msg.message}
        </p>
      ) : null}
    </div>
  );
}
