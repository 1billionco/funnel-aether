import type { Market } from "../credits/plans";
import type { FormFields } from "./validation";

/** Accent colours for hosted forms; each keeps white button text at WCAG AA contrast. */
export const FORM_ACCENTS = [
  { value: "#0F766E", label: "Teal" },
  { value: "#15803D", label: "Green" },
  { value: "#3B5BDB", label: "Blue" },
  { value: "#7E22CE", label: "Purple" },
  { value: "#B42318", label: "Red" },
  { value: "#15171F", label: "Ink" },
] as const;

export function isAllowedAccent(hex: string) {
  return FORM_ACCENTS.some((a) => a.value.toLowerCase() === hex.toLowerCase());
}

/** Sensible starting copy for a new form. The owner edits all of it. */
export function defaultFormCopy(businessName: string, market: Market) {
  return {
    title: `Get in touch with ${businessName}`,
    intro:
      market === "NG"
        ? "Leave your details and we'll get back to you, usually the same day."
        : "Leave your details and we'll get back to you within one working day.",
    consentText: `Yes, ${businessName} can email me about offers and news. I can unsubscribe at any time.`,
    whatsappOptInText: `Yes, ${businessName} can message me on WhatsApp.`,
    thankYou: "Thank you. We've got your details and will be in touch soon.",
    fields: {
      email: "required",
      phone: market === "NG" ? "required" : "optional",
      company: market === "UK" ? "optional" : "off",
      message: "optional",
    } satisfies FormFields,
  };
}

/** A readable, unguessable-enough public slug: business-name-xxxx. */
export function formSlug(businessName: string, random = Math.random) {
  const base =
    businessName
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "form";
  const suffix = Math.floor(random() * 36 ** 4)
    .toString(36)
    .padStart(4, "0");
  return `${base.length < 3 ? `form-${base}` : base}-${suffix}`;
}

export function publicFormUrl(origin: string, slug: string) {
  return `${origin.replace(/\/$/, "")}/f/${slug}`;
}

export function embedSnippet(origin: string, slug: string, title: string) {
  const src = `${publicFormUrl(origin, slug)}?embed=1`;
  const safeTitle = title.replace(/[<>"&]/g, "");
  return `<iframe src="${src}" title="${safeTitle}" width="100%" height="640" style="border:0;max-width:560px" loading="lazy"></iframe>`;
}
