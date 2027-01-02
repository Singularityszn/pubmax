// The check-ins and skips that this device holds until the server has them.
// Only their place in storage lives here. lib/planMutationOutbox.ts sends them.
//
// A held check-in names a pub and belongs to one owner, as the saved copy of
// the plan does (lib/planDeviceCopy.ts), and it leaves the device with that copy.

import type { NightCrawlActionType } from "@/lib/nightCrawl";
import { PLAN_HTTP_ONLY_SESSION } from "@/lib/planSessionCapability";

export const PLAN_MUTATION_OUTBOX_KEY = "pubmaxx:plan-mutation-outbox:v1";
export const PLAN_MUTATION_OUTBOX_EVENT = "pubmaxx:plan-mutation-outbox";

type CheckInStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export type PlanMutationOutboxEntry = {
  version: 1;
  /** The account that made the tap, or null for a guest seat. Undefined: this page could not name the account, so the tap is never stored. */
  owner: string | null | undefined;
  id: string;
  planId: string;
  scope: string;
  idempotencyKey: string;
  method: "POST";
  path: string;
  body: { type: NightCrawlActionType; stopPosition: number; memberToken: string; expectedRouteRevision?: number; venueId?: string };
  /** Cursor before the optimistic advance — needed to roll back after a failed replay. */
  previousCursor: number;
  /** Cursor after the optimistic advance. */
  optimisticCursor: number;
  venueName: string;
  fingerprint: string;
  createdAt: number;
  attempts: number;
  lastAttemptAt?: number;
  /** Lost: the app removed the tap before the server had it. The row names no pub, and night mode shows it once. */
  status: "pending" | "conflict" | "forbidden" | "rejected" | "lost";
  lastHttpStatus?: number;
  retryAt?: number;
  /** An arrival from the Night card. Until its first send the person can take it back. */
  undoable?: true;
  /** The night is ending from this arrival, so nobody takes it back, in this tab or another. */
  kept?: true;
  /** The replay was refused because the route changed after the tap. */
  routeChanged?: true;
};

/** A row with no owner is from before rows had one. Nobody may send it. */
function isHeldCheckIn(value: unknown): value is PlanMutationOutboxEntry {
  if (!value || typeof value !== "object") return false;
  const row = value as PlanMutationOutboxEntry;
  return row.version === 1 &&
    (row.owner === null || typeof row.owner === "string") &&
    typeof row.id === "string" &&
    typeof row.planId === "string" &&
    typeof row.scope === "string" &&
    typeof row.idempotencyKey === "string" &&
    typeof row.path === "string" &&
    row.body?.memberToken === PLAN_HTTP_ONLY_SESSION &&
    (row.body.type === "arrived" || row.body.type === "skipped") &&
    typeof row.body.stopPosition === "number" &&
    typeof row.previousCursor === "number" &&
    typeof row.optimisticCursor === "number" &&
    typeof row.venueName === "string";
}

/** A tap is about a pub, and the host can move that pub. Only a row that names no pub goes by its place in the route. */
export function samePub(left: PlanMutationOutboxEntry, right: PlanMutationOutboxEntry): boolean {
  if (left.planId !== right.planId) return false;
  return left.body.venueId && right.body.venueId
    ? left.body.venueId === right.body.venueId
    : left.body.stopPosition === right.body.stopPosition;
}

/** A second tap of one kind at one pub takes the place of the first. */
export function sameTap(left: PlanMutationOutboxEntry, right: PlanMutationOutboxEntry): boolean {
  return left.body.type === right.body.type && samePub(left, right);
}

function parse(local: CheckInStorage | null): unknown[] {
  try {
    const rows: unknown = JSON.parse(local?.getItem(PLAN_MUTATION_OUTBOX_KEY) ?? "[]");
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
}

export function readHeldCheckIns(local: CheckInStorage | null): PlanMutationOutboxEntry[] {
  // A row without a time goes first and the server dates it.
  return parse(local).filter(isHeldCheckIn).map((row) => Number.isFinite(row.createdAt) ? row : { ...row, createdAt: 0 });
}

/** False when this storage takes nothing. */
export function writeHeldCheckIns(local: CheckInStorage | null, rows: readonly PlanMutationOutboxEntry[]): boolean {
  if (!local) return false;
  try {
    if (rows.length > 0) local.setItem(PLAN_MUTATION_OUTBOX_KEY, JSON.stringify(rows));
    else local.removeItem(PLAN_MUTATION_OUTBOX_KEY);
    return true;
  } catch {
    return false;
  }
}

/** What stays of a tap that nobody sends any more, for the person who is here now. */
export function lostCheckIn(row: PlanMutationOutboxEntry, owner: string | null): PlanMutationOutboxEntry {
  const { type, stopPosition, memberToken } = row.body;
  return { ...row, owner, status: "lost", venueName: "", fingerprint: "", retryAt: undefined, body: { type, stopPosition, memberToken } };
}

/** A guest's check-in is not sent for the account that signs in. That person reads that it did not go out. */
export function loseGuestCheckIns(local: CheckInStorage | null, userId: string): void {
  const rows = readHeldCheckIns(local);
  if (!rows.some((row) => row.owner === null)) return;
  const own = rows.filter((row) => row.owner !== null);
  const lost = rows.filter((row) => row.owner === null && !own.some((other) => sameTap(other, row)));
  if (!writeHeldCheckIns(local, [...own, ...lost.map((row) => lostCheckIn(row, userId))])) return;
  if (typeof window !== "undefined") window.dispatchEvent(new Event(PLAN_MUTATION_OUTBOX_EVENT));
}

/** Drops every row that fails `keep`, and every row that names no owner. */
export function keepHeldCheckIns(local: CheckInStorage | null, keep: (row: PlanMutationOutboxEntry) => boolean): void {
  const rows = parse(local);
  const kept = rows.filter(isHeldCheckIn).filter(keep);
  if (kept.length === rows.length || !writeHeldCheckIns(local, kept)) return;
  if (typeof window !== "undefined") window.dispatchEvent(new Event(PLAN_MUTATION_OUTBOX_EVENT));
}
