import { z } from "zod";

/** Optional form fields. Name is always asked; at least one of email/phone is required. */
export const FIELD_KEYS = ["email", "phone", "company", "message"] as const;
export type FieldKey = (typeof FIELD_KEYS)[number];
export const fieldModeSchema = z.enum(["off", "optional", "required"]);
export type FieldMode = z.infer<typeof fieldModeSchema>;

export const formFieldsSchema = z
  .object({
    email: fieldModeSchema,
    phone: fieldModeSchema,
    company: fieldModeSchema,
    message: fieldModeSchema,
  })
  .refine((f) => f.email !== "off" || f.phone !== "off", {
    message: "Ask for at least an email address or a phone number.",
  });
export type FormFields = z.infer<typeof formFieldsSchema>;

export const DEFAULT_FIELDS: FormFields = {
  email: "required",
  phone: "optional",
  company: "off",
  message: "optional",
};

/** Safe to parse what's stored in forms.fields (falls back to defaults). */
export function readFields(value: unknown): FormFields {
  const parsed = formFieldsSchema.safeParse(value);
  return parsed.success ? parsed.data : DEFAULT_FIELDS;
}

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Pick a colour.");

/** The form editor (owners and editors). */
export const formSettingsSchema = z.object({
  title: z.string().trim().min(1, "Give your form a title.").max(120),
  intro: z.string().trim().max(600).optional(),
  fields: formFieldsSchema,
  consentText: z.string().trim().min(10, "Write the sentence people agree to.").max(600),
  whatsappOptInText: z.string().trim().max(300).optional(),
  thankYou: z.string().trim().max(600).optional(),
  whatsappNumber: z
    .string()
    .trim()
    .max(32)
    .regex(/^[+\d\s()-]*$/, "Use digits, spaces and + only.")
    .optional(),
  accent: hex,
  isActive: z.boolean(),
});
export type FormSettings = z.infer<typeof formSettingsSchema>;

const email = z.string().trim().toLowerCase().max(254).email("Enter a valid email address.");
const phone = z
  .string()
  .trim()
  .max(32)
  .regex(/^[+\d\s()-]{6,32}$/, "Enter a valid phone number.");

const blankToUndefined = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);
const off = z
  .unknown()
  .optional()
  .transform(() => undefined);

/** A text field that is off, optional or required, with an extra format check. */
function field(
  mode: FieldMode,
  max: number,
  requiredMessage: string,
  check?: (v: string) => string | null,
) {
  if (mode === "off") return off;
  const base = z
    .string()
    .trim()
    .max(max)
    .superRefine((v, ctx) => {
      const problem = check?.(v);
      if (problem) ctx.addIssue({ code: "custom", message: problem });
    });
  return mode === "required"
    ? z.preprocess((v) => (typeof v === "string" ? v : ""), base.min(1, requiredMessage))
    : z.preprocess(blankToUndefined, base.optional());
}

const emailProblem = (v: string) =>
  email.safeParse(v).success ? null : "Enter a valid email address.";
const phoneProblem = (v: string) =>
  phone.safeParse(v).success ? null : "Enter a valid phone number.";

/** Builds the public submission schema from a form's field settings. */
export function submissionSchema(fields: FormFields) {
  return z.object({
    name: z.string().trim().min(1, "Enter your name.").max(120),
    email: field(fields.email, 254, "Enter your email address.", emailProblem).transform((v) =>
      typeof v === "string" ? v.toLowerCase() : v,
    ),
    phone: field(fields.phone, 32, "Enter your phone number.", phoneProblem),
    company: field(fields.company, 160, "Enter your company name."),
    message: field(fields.message, 2000, "Tell us a little about what you need."),
    emailConsent: z.preprocess((v) => v === "on" || v === "true" || v === true, z.boolean()),
    whatsappOptIn: z.preprocess((v) => v === "on" || v === "true" || v === true, z.boolean()),
  });
}

/** UTM and referral parameters kept with a lead (simple attribution, §2.8). */
export const UTM_KEYS = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_content",
  "utm_term",
  "ref",
] as const;

export function pickUtm(input: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of UTM_KEYS) {
    const v = input[key];
    if (typeof v === "string" && v.trim()) out[key] = v.trim().slice(0, 120);
  }
  return out;
}

/** Manual add by the team. */
export const manualLeadSchema = z
  .object({
    name: z.string().trim().min(1, "Enter a name.").max(120),
    email: z.preprocess(blankToUndefined, email.optional()),
    phone: z.preprocess(blankToUndefined, phone.optional()),
    company: z.preprocess(blankToUndefined, z.string().trim().max(160).optional()),
    notes: z.preprocess(blankToUndefined, z.string().trim().max(4000).optional()),
  })
  .refine((v) => v.email || v.phone, {
    message: "Add an email address or a phone number.",
    path: ["email"],
  });

export const leadStatusSchema = z.enum(["new", "contacted", "qualified", "customer", "lost"]);

export const formSlugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9](?:[a-z0-9-]{2,58}[a-z0-9])$/, "Use 4–60 letters, numbers and dashes.");
