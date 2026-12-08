// A Plan's cover photo: the one object key shape, the reader-facing state and
// the address the bytes leave through. Pure, so the picker, the route and the
// account-deletion sweep read the same rule.

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const KEY = new RegExp(`^plan-covers/(${UUID})/(${UUID})\\.jpg$`);

export const PLAN_COVER_FIELD = "photo";
export const PLAN_COVER_OUTPUT_WIDTH = 1280;

export type PlanCoverState = {
  /** False while migration 0310 is not applied: no surface offers a cover then. */
  available: boolean;
  coverId: string | null;
  canEdit: boolean;
};

export type PlanCoverFailure = "invalid" | "forbidden" | "not_found" | "unavailable" | "error";
export type PlanCoverResult =
  | ({ ok: true } & PlanCoverState)
  | { ok: false; error: PlanCoverFailure; message?: string };

export function planCoverObjectKey(planId: string, coverId: string): string {
  return `plan-covers/${planId}/${coverId}.jpg`;
}

/** The cover id a stored key names, or null when the key is not this Plan's. */
export function planCoverIdFromKey(planId: string, key: unknown): string | null {
  const match = typeof key === "string" ? KEY.exec(key) : null;
  return match && match[1] === planId ? match[2] ?? null : null;
}

export function isPlanCoverState(value: unknown): value is PlanCoverState {
  if (!value || typeof value !== "object") return false;
  const row = value as Record<string, unknown>;
  return typeof row.available === "boolean" && typeof row.canEdit === "boolean"
    && (row.coverId === null || (typeof row.coverId === "string" && new RegExp(`^${UUID}$`).test(row.coverId)));
}

/** The bytes' address. The cover id only names the version: the route decides who reads it. */
export function planCoverUrl(planId: string, coverId: string): string {
  return `/api/plans/${planId}/cover?v=${coverId}`;
}
