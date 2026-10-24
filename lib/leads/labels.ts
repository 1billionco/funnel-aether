/** Shared by server and client components (constants can't cross a "use client" boundary). */
export const STATUS_LABELS = {
  new: "New",
  contacted: "Contacted",
  qualified: "Qualified",
  customer: "Customer",
  lost: "Lost",
} as const;

export const SOURCE_LABELS = { form: "Form", manual: "Added by you", import: "Imported" } as const;
