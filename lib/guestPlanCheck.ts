// An account can reach this tab before the proof of whose sign-in it was. The
// session comes over a broadcast channel and the proof through storage, and no
// browser promises an order between them. So a tab that asked for a link holds
// the arrival back for a moment. Its Plan is hidden until that moment ends.

import { deviceAccountOwner, dropSomebodyElsesPlan, tabHoldsPriceDraft } from "@/lib/deviceAccountIdentity";
import { guestPlanAwaitsProof } from "@/lib/guestPlanProof";
import { PLAN_ONBOARDING_ALTERNATIVE_KEY } from "@/lib/planDraftStorage";
import { ownerIsAway } from "@/lib/planOwnerHold";
import { linkPlanAwaitsProof, PLAN_HANDOFF_SESSION_KEYS } from "@/lib/planSignIn";
import { safeLocalStorage, safeSessionStorage, safeStorageGet } from "@/lib/safeStorage";
import { holdsUnstoredWork } from "@/lib/tabNotes";

/** A proof took up to one second to arrive in a busy browser. A proof that comes later than this is ignored. */
export const GUEST_PLAN_CHECK_MS = 3_000;

type Check = { userId: string; held: (() => void)[]; startedAt: number; slept: boolean; timer?: ReturnType<typeof setTimeout> };

let check: Check | null = null;
const listeners = new Set<() => void>();

export const readGuestPlanCheck = (): boolean => check !== null;
export function subscribeGuestPlanCheck(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function publish(next: Check | null): void {
  check = next;
  for (const listener of [...listeners]) listener();
}

/** This tab holds the Plan, stored or only on the screen, the older one that it can restore, or a price draft, and asked for the link. */
function tabAwaitsProof(userId: string): boolean {
  const session = safeSessionStorage();
  return ([...PLAN_HANDOFF_SESSION_KEYS, PLAN_ONBOARDING_ALTERNATIVE_KEY].some((key) => safeStorageGet(session, key) !== null) || tabHoldsPriceDraft(session) || holdsUnstoredWork(session, "plan"))
    && guestPlanAwaitsProof(safeLocalStorage(), session, userId);
}

/** Binding this tab first would clear the device's half of a Plan that another tab may prove. */
function deviceAwaitsProof(userId: string): boolean {
  const local = safeLocalStorage();
  return (deviceAccountOwner(local) === null || ownerIsAway(local, userId)) && linkPlanAwaitsProof(local, safeSessionStorage(), userId);
}

const awaitsProof = (userId: string) => tabAwaitsProof(userId) || deviceAwaitsProof(userId);

function startClock(current: Check): void {
  current.startedAt = Date.now();
  current.timer = setTimeout(() => {
    // A phone that slept wakes to the timer and the proof together, in any order.
    const slept = Date.now() - current.startedAt > 2 * GUEST_PLAN_CHECK_MS;
    if (!slept || current.slept) return finish();
    current.slept = true;
    startClock(current);
  }, GUEST_PLAN_CHECK_MS);
}

/** Applies what was held back. The Plan shows again only after that, so an account that proved nothing never sees it. */
function finish(): void {
  const current = check;
  if (!current) return;
  clearTimeout(current.timer);
  window.removeEventListener("storage", recheckGuestPlan);
  try {
    for (let act = current.held.shift(); act; act = current.held.shift()) act();
  } finally {
    publish(null);
  }
}

function recheckGuestPlan(): void {
  if (check && !awaitsProof(check.userId)) finish();
}

/** The session went away before it was applied, so there is nobody left to check. */
function abandonGuestPlanCheck(): void {
  if (check) check.held = [];
  finish();
}

/** Runs an auth event's work now, or after the check when it brings an account that still owes its proof. */
export function guestPlanCheckedFirst<S extends { user: { id: string } }>(apply: (event: string, session: S | null) => void): typeof apply {
  return (event, session) => {
    if (event === "SIGNED_OUT") abandonGuestPlanCheck();
    if (session) afterGuestPlanCheck(session.user.id, () => apply(event, session));
    else apply(event, session);
  };
}

/** Runs `act` at once, or after the check when `userId` still owes this tab its proof. */
export function afterGuestPlanCheck(userId: string, act: () => void): void {
  if (check && check.userId !== userId) abandonGuestPlanCheck();
  if (check) { check.held.push(act); return; }
  if (!awaitsProof(userId)) { act(); return; }
  // A tab that asked for no link owes its own Plan no wait.
  if (!tabAwaitsProof(userId)) dropSomebodyElsesPlan(userId, safeLocalStorage(), safeSessionStorage(), true);
  const next: Check = { userId, held: [act], startedAt: 0, slept: false };
  window.addEventListener("storage", recheckGuestPlan);
  startClock(next);
  publish(next);
}
