import { PUB_SAVE_KEY, readPubSave, safePubSaveReturnTo } from "@/lib/pubSaveIntent";
import type { Route } from "next";
import type { DoorMarkerStorage } from "@/lib/doorMarker";

export const PUB_VISIT_DOOR_PREFIX = "pubmax:visit-door:v1:";
const TTL = 30 * 60_000;
const RETURN = /^\/pubs\/venue-[\w-]{1,58}\?wantToVisit=[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

export function safePubVisitReturnTo(raw: string | null | undefined): Route | null {
  return raw && RETURN.test(raw) ? raw as Route : null;
}

type Visit = { at: number; name?: string; attempt?: string; owner?: string };

function read(storage: DoorMarkerStorage | null, path: string): Visit | null {
  if (!storage || !safePubVisitReturnTo(path)) return null;
  try {
    const key = PUB_VISIT_DOOR_PREFIX + path;
    const value = JSON.parse(storage.getItem(key) ?? "null") as Visit | null;
    const now = Date.now();
    if (value && Number.isSafeInteger(value.at) && value.at <= now && now - value.at < TTL) return value;
    storage.removeItem(key);
  } catch { /* Missing proof cannot authorise a write. */ }
  return null;
}

// A guest choice stays unowned while a session restores. Only the login
// for that exact destination may assign it to an account.
function pendingChoice(storage: DoorMarkerStorage, next: string | null | undefined) {
  if (!next) return null;
  const claim = "/u/you?returnTo=";
  try {
    const path = next.startsWith(claim) ? decodeURIComponent(next.slice(claim.length)) : next;
    const visit = read(storage, path);
    if (visit && !visit.owner) return { key: PUB_VISIT_DOOR_PREFIX + path, marker: visit };
    const target = safePubSaveReturnTo(path);
    if (!target) return null;
    const save = readPubSave(storage);
    return save?.owner === null && save.target === target ? { key: PUB_SAVE_KEY, marker: save } : null;
  } catch { return null; }
}

/** A guest tap is pending until its own login succeeds. Sign-up may take a handle detour. */
export function preparePubVisit(storage: DoorMarkerStorage | null, venueId: string, userId?: string, name?: string): Route | null {
  const next = safePubVisitReturnTo(`/pubs/${venueId}?wantToVisit=${globalThis.crypto?.randomUUID?.()}`);
  if (!next) return null;
  try {
    storage?.setItem(PUB_VISIT_DOOR_PREFIX + next, JSON.stringify({ at: Date.now(), name } satisfies Visit));
  } catch { /* Without the marker, the read below refuses the visit. */ }
  if (userId) confirmPubVisit(storage, next, userId);
  return read(storage, next) ? next : null;
}

/** The pub a guest tapped on this device, for the sign-in heading. */
export function guestPubVisitName(storage: DoorMarkerStorage | null, path: string): string | null {
  const visit = read(storage, path);
  return visit && !visit.owner && typeof visit.name === "string" ? visit.name || null : null;
}

export function bindPubVisitAttempt(storage: DoorMarkerStorage, next: string, attempt: string) {
  const choice = pendingChoice(storage, next);
  if (!choice) return;
  try {
    storage.setItem(choice.key, JSON.stringify({ ...choice.marker, attempt }));
  } catch { /* The sign-in can still proceed. */ }
}

// Providers and email return through an owned attempt. Password and phone
// install the verified session directly on the login page.
export function confirmPubVisit(
  storage: DoorMarkerStorage | null, next: string | null | undefined, userId: string | undefined,
  callback?: { localAttemptOwned: boolean; attempt: { attemptId: string | null; providerError: boolean } },
) {
  if (!storage || !userId) return;
  const choice = pendingChoice(storage, next);
  if (!choice) return;
  const { attempt, ...marker } = choice.marker;
  if (callback && (!callback.localAttemptOwned || callback.attempt.providerError ||
      !callback.attempt.attemptId || callback.attempt.attemptId !== attempt)) return;
  try {
    storage.setItem(choice.key, JSON.stringify({ ...marker, owner: userId }));
  } catch { /* A failed handoff must never interrupt sign-in. */ }
}

export function pendingPubVisit(storage: DoorMarkerStorage | null, path: string, userId: string): boolean {
  return !!userId && read(storage, path)?.owner === userId;
}

export function cancelPubVisit(storage: DoorMarkerStorage | null, path: string | null): void {
  if (!safePubVisitReturnTo(path)) return;
  try { storage?.removeItem(PUB_VISIT_DOOR_PREFIX + path); } catch { /* Best effort. */ }
}

export function takePubVisit(storage: DoorMarkerStorage | null, path: string, venueId: string, userId: string): boolean {
  if (!storage || !path.startsWith(`/pubs/${venueId}?`) || !pendingPubVisit(storage, path, userId)) return false;
  try {
    storage.removeItem(PUB_VISIT_DOOR_PREFIX + path);
    return storage.getItem(PUB_VISIT_DOOR_PREFIX + path) === null;
  } catch { return false; }
}
