"use client";

import { useActionState, useState } from "react";
import { Check, Copy, Download, ExternalLink } from "lucide-react";

import { saveForm, type LeadActionState } from "@/app/(app)/[org]/_actions/leads";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { FORM_ACCENTS } from "@/lib/leads/forms";
import type { FieldMode, FormFields } from "@/lib/leads/validation";

export interface FormEditorValues {
  title: string;
  intro: string;
  fields: FormFields;
  consentText: string;
  whatsappOptInText: string;
  thankYou: string;
  whatsappNumber: string;
  accent: string;
  isActive: boolean;
}

const FIELD_LABELS: Record<keyof FormFields, string> = {
  email: "Email",
  phone: "Phone or WhatsApp number",
  company: "Company",
  message: "Message (“How can we help?”)",
};

const selectClass =
  "h-11 rounded-input border border-line bg-surface px-3 text-base text-ink sm:w-40";

export function FormEditor({
  slug,
  formId,
  initial,
  disabled,
}: {
  slug: string;
  formId: string | null;
  initial: FormEditorValues;
  disabled?: boolean;
}) {
  const [state, action, pending] = useActionState<LeadActionState, FormData>(
    saveForm.bind(null, slug, formId),
    {},
  );
  const [accent, setAccent] = useState(initial.accent);
  const err = (k: string) =>
    state.errors?.[k] ? <p className="text-sm text-danger-fg">{state.errors[k]}</p> : null;

  return (
    <form action={action} className="flex flex-col gap-6">
      <fieldset disabled={disabled} className="flex flex-col gap-6">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="form-title">Heading</Label>
          <Input id="form-title" name="title" defaultValue={initial.title} required />
          {err("title")}
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="form-intro">Short introduction</Label>
          <Textarea id="form-intro" name="intro" rows={2} defaultValue={initial.intro} />
        </div>

        <fieldset className="flex flex-col gap-3">
          <legend className="mb-2 font-medium">What to ask for</legend>
          <p className="text-sm text-muted">
            Name is always asked. Fewer questions means more people finish.
          </p>
          {(Object.keys(FIELD_LABELS) as (keyof FormFields)[]).map((k) => (
            <div
              key={k}
              className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:justify-between"
            >
              <Label htmlFor={`field-${k}`}>{FIELD_LABELS[k]}</Label>
              <select
                id={`field-${k}`}
                name={`field_${k}`}
                defaultValue={initial.fields[k]}
                className={selectClass}
              >
                {(["off", "optional", "required"] as FieldMode[]).map((m) => (
                  <option key={m} value={m}>
                    {m === "off" ? "Don't ask" : m === "optional" ? "Optional" : "Required"}
                  </option>
                ))}
              </select>
            </div>
          ))}
          {err("fields")}
        </fieldset>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="form-consent">Email consent sentence</Label>
          <Textarea
            id="form-consent"
            name="consentText"
            rows={2}
            defaultValue={initial.consentText}
            required
          />
          <p className="text-sm text-muted">
            Shown next to an unticked box. We store this exact sentence and the time with each lead
            who ticks it. Only they can be included in email campaigns.
          </p>
          {err("consentText")}
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="form-wa-optin">WhatsApp opt-in sentence (optional)</Label>
          <Input
            id="form-wa-optin"
            name="whatsappOptInText"
            defaultValue={initial.whatsappOptInText}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="form-thanks">Thank-you message</Label>
          <Textarea id="form-thanks" name="thankYou" rows={2} defaultValue={initial.thankYou} />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="form-wa">WhatsApp number for the thank-you page (optional)</Label>
          <Input
            id="form-wa"
            name="whatsappNumber"
            type="tel"
            defaultValue={initial.whatsappNumber}
            placeholder="Leave blank to use your brand's number"
          />
          <p className="text-sm text-muted">
            Adds a “Chat with us on WhatsApp” button after they submit.
          </p>
          {err("whatsappNumber")}
        </div>

        <fieldset>
          <legend className="mb-2 font-medium">Colour</legend>
          <input type="hidden" name="accent" value={accent} />
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Form colour">
            {FORM_ACCENTS.map((a) => (
              <button
                key={a.value}
                type="button"
                role="radio"
                aria-checked={accent === a.value}
                aria-label={a.label}
                onClick={() => setAccent(a.value)}
                className="grid size-11 place-items-center rounded-full border-2 border-transparent aria-checked:border-ink"
              >
                <span
                  className="grid size-8 place-items-center rounded-full text-white"
                  style={{ backgroundColor: a.value }}
                >
                  {accent === a.value ? <Check className="size-4" aria-hidden /> : null}
                </span>
              </button>
            ))}
          </div>
          {err("accent")}
        </fieldset>

        <label className="flex items-center justify-between gap-4">
          <span>
            <span className="font-medium">Form is open</span>
            <span className="block text-sm text-muted">Turn off to stop new submissions.</span>
          </span>
          <Switch name="isActive" defaultChecked={initial.isActive} />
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
          {pending ? "Saving…" : formId ? "Save changes" : "Create form"}
        </Button>
      ) : null}
    </form>
  );
}

function CopyField({
  label,
  value,
  multiline,
}: {
  label: string;
  value: string;
  multiline?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const id = `copy-${label.toLowerCase().replace(/\W+/g, "-")}`;
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <div className="flex gap-2">
        {multiline ? (
          <Textarea id={id} readOnly value={value} rows={3} className="font-mono text-xs" />
        ) : (
          <Input id={id} readOnly value={value} className="font-mono text-sm" />
        )}
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label={`Copy ${label.toLowerCase()}`}
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(value);
              setCopied(true);
              setTimeout(() => setCopied(false), 2000);
            } catch {
              (document.getElementById(id) as HTMLInputElement | null)?.select();
            }
          }}
        >
          {copied ? <Check /> : <Copy />}
        </Button>
      </div>
      <span aria-live="polite" className="sr-only">
        {copied ? "Copied" : ""}
      </span>
    </div>
  );
}

/** Link, embed code and QR code for a form (spec §7.4 #5). */
export function SharePanel({
  url,
  embed,
  qrSvgUrl,
  qrPngUrl,
  lite,
}: {
  url: string;
  embed: string;
  qrSvgUrl: string;
  qrPngUrl: string;
  lite?: boolean;
}) {
  return (
    <div className="flex flex-col gap-5">
      <CopyField label="Link" value={url} />
      <Button asChild variant="outline" size="sm" className="self-start">
        <a href={url} target="_blank" rel="noreferrer">
          <ExternalLink /> Open your form
        </a>
      </Button>
      <CopyField label="Embed code for your website" value={embed} multiline />
      <div className="flex flex-col gap-2">
        <p className="text-sm font-medium">QR code</p>
        {!lite ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={qrSvgUrl}
            alt="QR code that opens your form"
            width={160}
            height={160}
            className="rounded-input border border-line bg-white p-2"
          />
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline" size="sm">
            <a href={`${qrPngUrl}&download=1`}>
              <Download /> PNG (for print and social)
            </a>
          </Button>
          <Button asChild variant="ghost" size="sm">
            <a href={`${qrSvgUrl}&download=1`}>SVG</a>
          </Button>
        </div>
        <p className="text-sm text-muted">
          Put it on flyers, your counter or shop window. Scans are tagged “qr”.
        </p>
      </div>
    </div>
  );
}
