"use client";

import { useActionState, useId } from "react";
import { CheckCircle2, MessageCircle } from "lucide-react";

import { submitPublicForm, type PublicFormState } from "@/app/f/[slug]/actions";
import { Input, Textarea } from "@/components/ui/input";
import type { FieldMode, FormFields } from "@/lib/leads/validation";

interface Props {
  slug: string;
  title: string;
  intro: string | null;
  fields: FormFields;
  consentText: string;
  whatsappOptInText: string | null;
  thankYou: string | null;
  chatLink: string | null;
  businessName: string;
  utm: Record<string, string>;
}

const accentButton =
  "inline-flex h-12 w-full items-center justify-center gap-2 rounded-input px-6 text-base font-medium text-white transition-[filter] hover:brightness-95 disabled:opacity-60";

export function PublicLeadForm(props: Props) {
  const [state, action, pending] = useActionState<PublicFormState, FormData>(
    submitPublicForm.bind(null, props.slug, props.utm),
    {},
  );
  const id = useId();

  if (state.done || state.full) {
    return (
      <section
        className="rounded-card border border-line bg-surface p-6"
        aria-live="polite"
        role="status"
      >
        <CheckCircle2 className="size-8" style={{ color: "var(--form-accent)" }} aria-hidden />
        <h1 className="mt-3 font-display text-2xl">
          {state.full ? "Thanks for your interest" : "Thank you"}
        </h1>
        <p className="mt-2 text-muted">
          {state.full
            ? `${props.businessName} can't take new enquiries through this form right now.`
            : props.thankYou || "We've got your details and will be in touch soon."}
        </p>
        {props.chatLink ? (
          <a
            href={props.chatLink}
            className={`${accentButton} mt-6`}
            style={{ backgroundColor: "var(--form-accent)" }}
          >
            <MessageCircle className="size-5" aria-hidden />
            {state.full ? "Message them on WhatsApp" : "Chat with us on WhatsApp"}
          </a>
        ) : null}
      </section>
    );
  }

  const field = (
    key: "email" | "phone" | "company",
    label: string,
    type: string,
    autoComplete: string,
    mode: FieldMode,
  ) =>
    mode === "off" ? null : (
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-${key}`} className="text-sm font-medium">
          {label}
          {mode === "optional" ? <span className="font-normal text-muted"> (optional)</span> : null}
        </label>
        <Input
          id={`${id}-${key}`}
          name={key}
          type={type}
          autoComplete={autoComplete}
          inputMode={key === "phone" ? "tel" : key === "email" ? "email" : undefined}
          required={mode === "required"}
          defaultValue={state.values?.[key]}
          aria-invalid={!!state.errors?.[key] || undefined}
          aria-describedby={state.errors?.[key] ? `${id}-${key}-err` : undefined}
        />
        {state.errors?.[key] ? (
          <p id={`${id}-${key}-err`} className="text-sm text-danger-fg">
            {state.errors[key]}
          </p>
        ) : null}
      </div>
    );

  return (
    <form
      action={action}
      className="flex flex-col gap-5 rounded-card border border-line bg-surface p-6"
      noValidate
    >
      <div>
        <h1 className="font-display text-2xl">{props.title}</h1>
        {props.intro ? <p className="mt-2 text-muted">{props.intro}</p> : null}
      </div>

      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-name`} className="text-sm font-medium">
          Your name
        </label>
        <Input
          id={`${id}-name`}
          name="name"
          autoComplete="name"
          required
          defaultValue={state.values?.name}
          aria-invalid={!!state.errors?.name || undefined}
          aria-describedby={state.errors?.name ? `${id}-name-err` : undefined}
        />
        {state.errors?.name ? (
          <p id={`${id}-name-err`} className="text-sm text-danger-fg">
            {state.errors.name}
          </p>
        ) : null}
      </div>
      {field("email", "Email", "email", "email", props.fields.email)}
      {field("phone", "Phone or WhatsApp number", "tel", "tel", props.fields.phone)}
      {field("company", "Company", "text", "organization", props.fields.company)}
      {props.fields.message !== "off" ? (
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-message`} className="text-sm font-medium">
            How can we help?
            {props.fields.message === "optional" ? (
              <span className="font-normal text-muted"> (optional)</span>
            ) : null}
          </label>
          <Textarea
            id={`${id}-message`}
            name="message"
            rows={4}
            required={props.fields.message === "required"}
            defaultValue={state.values?.message}
            aria-invalid={!!state.errors?.message || undefined}
          />
          {state.errors?.message ? (
            <p className="text-sm text-danger-fg">{state.errors.message}</p>
          ) : null}
        </div>
      ) : null}

      {/* Honeypot: hidden from people and screen readers; bots fill it in. */}
      <div aria-hidden="true" className="absolute -left-[9999px] h-px w-px overflow-hidden">
        <label htmlFor={`${id}-website`}>Website</label>
        <input id={`${id}-website`} name="website" type="text" tabIndex={-1} autoComplete="off" />
      </div>

      <fieldset className="flex flex-col gap-3">
        <legend className="sr-only">Staying in touch</legend>
        {props.fields.email !== "off" ? (
          <label className="flex items-start gap-3 text-sm">
            <input
              type="checkbox"
              name="emailConsent"
              className="mt-0.5 size-5 shrink-0"
              style={{ accentColor: "var(--form-accent)" }}
            />
            <span>{props.consentText}</span>
          </label>
        ) : null}
        {props.fields.phone !== "off" && props.whatsappOptInText ? (
          <label className="flex items-start gap-3 text-sm">
            <input
              type="checkbox"
              name="whatsappOptIn"
              className="mt-0.5 size-5 shrink-0"
              style={{ accentColor: "var(--form-accent)" }}
            />
            <span>{props.whatsappOptInText}</span>
          </label>
        ) : null}
        <p className="text-xs text-muted">
          Ticking a box is optional. {props.businessName} will still reply to your enquiry.
        </p>
      </fieldset>

      {state.message ? (
        <p role="alert" className="text-sm text-danger-fg">
          {state.message}
        </p>
      ) : null}

      <button
        type="submit"
        disabled={pending}
        className={accentButton}
        style={{ backgroundColor: "var(--form-accent)" }}
      >
        {pending ? "Sending…" : "Send"}
      </button>
    </form>
  );
}
