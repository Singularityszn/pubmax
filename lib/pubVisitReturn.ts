import type { Route } from "next";
import { consumeDoorTaken, markDoorTaken, peekDoorTaken, type DoorMarkerStorage } from "@/lib/doorMarker";

export const PUB_VISIT_DOOR_PREFIX = "pubmax:visit-door:v1:";
const TTL = 30 * 60_000;
const RETURN = /^\/pubs\/venue-[\w-]{1,58}\?wantToVisit=[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

export function safePubVisitReturnTo(raw: string | null | undefined): Route | null {
  return raw && RETURN.test(raw) ? raw as Route : null;
}

/** A URL by itself never authorises a save. The email link can open in a new tab. */
export function preparePubVisit(storage: DoorMarkerStorage | null, venueId: string): Route | null {
  const next = safePubVisitReturnTo(`/pubs/${venueId}?wantToVisit=${globalThis.crypto?.randomUUID?.()}`);
  if (!next) return null;
  markDoorTaken(storage, PUB_VISIT_DOOR_PREFIX + next, Date.now());
  return pendingPubVisit(storage, next) ? next : null;
}

export function pendingPubVisit(storage: DoorMarkerStorage | null, path: string): boolean {
  return !!safePubVisitReturnTo(path) && peekDoorTaken(storage, PUB_VISIT_DOOR_PREFIX + path, Date.now(), TTL);
}

export function cancelPubVisit(storage: DoorMarkerStorage | null, path: string | null): void {
  if (safePubVisitReturnTo(path)) consumeDoorTaken(storage, PUB_VISIT_DOOR_PREFIX + path, Date.now(), TTL);
}

export function takePubVisit(storage: DoorMarkerStorage | null, path: string, venueId: string): boolean {
  return !!safePubVisitReturnTo(path) && path.startsWith(`/pubs/${venueId}?`) &&
    consumeDoorTaken(storage, PUB_VISIT_DOOR_PREFIX + path, Date.now(), TTL);
}
