export type MockMediaRef = {
  id: string;
  digest: string;
  alt: string;
  width: number;
  height: number;
};
export function isMockMediaRef(value: unknown): value is MockMediaRef {
  if (!value || typeof value !== "object") return false;
  const r = value as Partial<MockMediaRef>;
  return (
    typeof r.id === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(r.id) &&
    typeof r.digest === "string" &&
    /^[a-f0-9]{64}$/.test(r.digest) &&
    typeof r.alt === "string" &&
    r.alt.trim().length > 0 &&
    r.alt.length <= 500 &&
    Number.isInteger(r.width) &&
    (r.width ?? 0) > 0 &&
    (r.width ?? 0) <= 2048 &&
    Number.isInteger(r.height) &&
    (r.height ?? 0) > 0 &&
    (r.height ?? 0) <= 2048
  );
}
