// A member's own copy of a plan, kept on this device so the night still opens
// without signal. It holds the plan as the server last answered it to this
// member, and never a token, an invite link, a crew name or anyone's location.
//
// A copy speaks for one owner: an account, or the guest seat that joined
// (owner null). It is an identity artifact (lib/deviceAccountIdentity.ts), so
// sign-out and a change of account clear it with the rest. A check-in that waits
// for signal leaves the device with it, also when the server ends the session.

import type { PlanActionDTO, PlanDTO, PlanState, PlanStopDTO } from "@/lib/plan";
import type { PlanDrink } from "@/lib/planDrinkServing";
import { isPlanId } from "@/lib/planId";
import { keepHeldCheckIns, loseGuestCheckIns } from "@/lib/planHeldCheckIns";
import type { PlanPresentation } from "@/lib/planPresentation";
import { planScheduledEndMs } from "@/lib/inviteExpiry";

export const PLAN_COPIES_KEY = "pubmax:plan-copies:v1";
const CHANGE_EVENT = "pubmax:plan-copies";
const MAX_COPIES = 4;
/** A copy outlives its night by this long, for the morning after. */
const KEPT_AFTER_THE_NIGHT_MS = 48 * 60 * 60 * 1000;

type CopyStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

type PlanCopyStop = Pick<PlanStopDTO, "venueId" | "venueName" | "position" | "selectedDrinkPriceEvidence" | "listedPint"> & {
  estimatedPintPricePence?: number;
};

export type PlanCopy = {
  owner: string | null;
  /** When the server answered this plan. */
  savedAt: number;
  /** This member may check in. Those taps wait in the outbox. */
  canCheckIn: boolean;
  /** The envelopes stay shut in the copy as they were in the plan. */
  mystery: { mysteryEnabled: boolean; memberId: string } | null;
  drink: PlanDrink;
  plan: Pick<PlanDTO, "id" | "title" | "startTime" | "createdAt" | "status"> & { routeRevision: number };
  ending: PlanState["ending"];
  stops: PlanCopyStop[];
  actions: PlanActionDTO[];
};

/** The mystery setting as the copy keeps it. Nothing in a copy can change it. */
export function planCopyMystery(copy: PlanCopy): PlanPresentation | null {
  return copy.mystery && { ...copy.mystery, canEdit: false, routeRevision: copy.plan.routeRevision };
}

const readAt = new WeakMap<object, number>();

/** When this answer first reached the page. A later render of the same answer is no fresher. */
export function planReadAt(answer: object): number {
  const at = readAt.get(answer) ?? Date.now();
  readAt.set(answer, at);
  return at;
}

function endsAt(copy: PlanCopy): number {
  return (planScheduledEndMs(copy.plan.startTime) ?? copy.savedAt) + KEPT_AFTER_THE_NIGHT_MS;
}

function isCopy(value: unknown): value is PlanCopy {
  const copy = value as Partial<PlanCopy> | null;
  return Boolean(copy) && typeof copy === "object" && (copy!.owner === null || typeof copy!.owner === "string")
    && Number.isFinite(copy!.savedAt) && isPlanId(copy!.plan?.id) && typeof copy!.plan?.startTime === "string"
    && Array.isArray(copy!.actions) && Array.isArray(copy!.stops)
    && copy!.stops.every((stop) => typeof stop?.venueId === "string" && typeof stop.venueName === "string" && Number.isInteger(stop.position));
}

function readAll(local: CopyStorage | null): PlanCopy[] {
  try {
    const rows: unknown = JSON.parse(local?.getItem(PLAN_COPIES_KEY) ?? "[]");
    return Array.isArray(rows) ? rows.filter(isCopy) : [];
  } catch {
    return [];
  }
}

function writeAll(local: CopyStorage | null, copies: readonly PlanCopy[]): void {
  try {
    if (copies.length > 0) local?.setItem(PLAN_COPIES_KEY, JSON.stringify(copies.slice(-MAX_COPIES)));
    else local?.removeItem(PLAN_COPIES_KEY);
  } catch {
    // A full or blocked storage keeps no copy. The live plan does not need one.
  }
  if (typeof window !== "undefined") window.dispatchEvent(new Event(CHANGE_EVENT));
}

/** The copies that pass, written back only when one goes. */
function keepOnly(local: CopyStorage | null, keep: (copy: PlanCopy) => boolean): void {
  const copies = readAll(local);
  const kept = copies.filter(keep);
  if (kept.length < copies.length) writeAll(local, kept);
}

export function readPlanCopy(local: CopyStorage | null, planId: string, owner: string | null, now = Date.now()): PlanCopy | null {
  return readAll(local).find((copy) => copy.plan.id === planId && copy.owner === owner && now < endsAt(copy)) ?? null;
}

export function savePlanCopy(local: CopyStorage | null, copy: PlanCopy): void {
  const copies = readAll(local);
  const held = copies.find((row) => row.plan.id === copy.plan.id);
  // Two readers of one plan can answer out of order. A check-in never goes back.
  const ahead = held?.owner === copy.owner && held.plan.routeRevision === copy.plan.routeRevision && held.actions.length > copy.actions.length;
  const next = [...copies.filter((row) => row !== held), ahead ? { ...copy, actions: held.actions } : copy];
  writeAll(local, next.filter((row) => Date.now() < endsAt(row)));
}

/** Night mode read a later check-in than the plan page did. */
export function savePlanCopyActions(local: CopyStorage | null, owner: string | null, state: PlanState): void {
  const held = readPlanCopy(local, state.plan.id, owner);
  if (!held || held.plan.routeRevision !== Number(state.plan.routeRevision ?? 1) || held.actions.length >= (state.actions?.length ?? 0)) return;
  savePlanCopy(local, { ...held, savedAt: Date.now(), actions: state.actions ?? [] });
}

/** The server says that this person is not in the plan. */
export function dropPlanCopy(local: CopyStorage | null, planId: string): void {
  keepOnly(local, (copy) => copy.plan.id !== planId);
  keepHeldCheckIns(local, (row) => row.planId !== planId);
}

/** `here` is the account that is signed in on this device, or null for a visitor. Every other copy is not theirs. */
export function dropPlanCopiesOfOthers(local: CopyStorage | null, here: string | null): void {
  keepOnly(local, (copy) => copy.owner === here);
  if (here !== null) loseGuestCheckIns(local, here);
  keepHeldCheckIns(local, (row) => row.owner === here);
}

export function dropEndedPlanCopies(local: CopyStorage | null, now = Date.now()): void {
  keepOnly(local, (copy) => now < endsAt(copy));
  // A check-in from before they had an owner. Nobody can send it.
  keepHeldCheckIns(local, () => true);
}

export function subscribePlanCopies(onChange: () => void): () => void {
  const onStorage = (event: StorageEvent) => { if (event.key === PLAN_COPIES_KEY || event.key === null) onChange(); };
  window.addEventListener(CHANGE_EVENT, onChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(CHANGE_EVENT, onChange);
    window.removeEventListener("storage", onStorage);
  };
}
