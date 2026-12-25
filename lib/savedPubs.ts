// Saved-venue lists with a pure core and an SSR-safe browser store.
// The account-backed path and its local fallback are described below.

import type { Route } from "next";
import { profilePath } from "@/lib/appLink";
import { readProviderAccountSignal } from "@/lib/authProviderRevision";
import { savedListPath } from "@/lib/savedListUrl";
import { discardBody } from "@/lib/responseBody";
import { normalizeHandle } from "@/lib/profiles";
import { isListTypeEligibleForVenue, WANT_TO_VISIT_LIST } from "@/lib/savedListPolicy";
import { captureDeviceAccount } from "@/lib/deviceAccountIdentity";
import { safeLocalStorage, safeSessionStorage } from "@/lib/safeStorage";
import { cleanText } from "@/lib/textClean";
import type { VenueKind } from "@/lib/venues";
import { authedActionJson, authedFetch } from "@/lib/authedFetch";
import { BEEN_HERE_LIST, emitBeenHereChanged } from "@/lib/beenHere";
import { loadVenueAliasMap } from "@/lib/venueAliasMap";

// A list is now free text (built-in suggestion OR a custom name).
export type ListType = string;

export type SavedPub = {
  venueId: string;
  listType: ListType;
  note?: string;
  // ISO timestamp of when it was saved — lets the UI show newest-first.
  savedAt: string;
};

const STORAGE_KEY = "pubmax:savedPubs:v1";
const savedPubsListeners = new Set<() => void>();

export function subscribeSavedPubs(onChange: () => void): () => void {
  savedPubsListeners.add(onChange);
  return () => { savedPubsListeners.delete(onChange); };
}

function notifySavedPubs() {
  for (const listener of savedPubsListeners) listener();
}

function captureSaveAccount() {
  const signal = readProviderAccountSignal();
  const ownsDevice = captureDeviceAccount(safeLocalStorage(), safeSessionStorage());
  return { signal, currentAccount: () => !signal.aborted && ownsDevice() };
}

export async function saveWantToVisit(handle: string, venueId: string): Promise<"saved" | "already_saved" | null> {
  const { signal, currentAccount } = captureSaveAccount();
  if (!currentAccount()) return null;
  try {
    const { response, body } = await authedActionJson<{ outcome?: unknown }>("/api/saved-pubs", {
      method: "POST",
      signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ handle, venueId, action: "wantToVisit" }),
    }, { requiresIdentity: true });
    if (!currentAccount() || !response.ok || (body?.outcome !== "saved" && body?.outcome !== "already_saved")) return null;
    // The server accepts only a current ID. Only an older local save can need alias resolution.
    const aliases = getSaved().some((row) => row.listType === WANT_TO_VISIT_LIST && row.venueId !== venueId)
      ? await loadVenueAliasMap() : null;
    if (!currentAccount()) return null;
    setSaved(aliases, venueId, WANT_TO_VISIT_LIST, true);
    notifySavedPubs();
    return body.outcome;
  } catch {
    return null;
  }
}

// ── Pure core (no window, no storage) ────────────────────────────────────────
// A saved entry is unique by (venueId, listType): the same pub can live in many
// lists, but only once per list. This key is the identity used for dedupe.
function savedKey(venueId: string, listType: string): string {
  return `${venueId}.${listType}`;
}

function keyOf(entry: SavedPub): string {
  return savedKey(entry.venueId, entry.listType);
}

// Insert-or-update: returns a NEW list with `entry` present exactly once for its
// (venueId, listType). If an entry with that key already exists it is replaced
// (so re-saving updates the note/timestamp) in place — order is preserved and
// no duplicate is ever introduced. Idempotent given identical input.
export function upsertSaved(list: readonly SavedPub[], entry: SavedPub): SavedPub[] {
  const key = keyOf(entry);
  let replaced = false;
  const next = list.map((e) => {
    if (keyOf(e) === key) {
      replaced = true;
      return entry;
    }
    return e;
  });
  if (!replaced) next.push(entry);
  return next;
}

// Remove the entry matching (venueId, listType). Returns a NEW list; removing a
// missing key is a no-op that still returns a fresh array (idempotent).
export function removeSaved(
  list: readonly SavedPub[],
  venueId: string,
  listType: string,
): SavedPub[] {
  const key = savedKey(venueId, listType);
  return list.filter((e) => keyOf(e) !== key);
}

// Is (venueId, listType) present in the list?
export function isSaved(
  list: readonly SavedPub[],
  venueId: string,
  listType: string,
): boolean {
  const key = savedKey(venueId, listType);
  return list.some((e) => keyOf(e) === key);
}

// Group a flat list into { listType: SavedPub[] }, only including lists that
// have at least one pub. Within a group, newest save first.
export function groupByList(list: readonly SavedPub[]): Partial<Record<ListType, SavedPub[]>> {
  const groups: Partial<Record<ListType, SavedPub[]>> = {};
  for (const entry of list) {
    (groups[entry.listType] ??= []).push(entry);
  }
  for (const key of Object.keys(groups) as ListType[]) {
    groups[key]!.sort((a, b) => b.savedAt.localeCompare(a.savedAt));
  }
  return groups;
}

// ── localStorage-backed store (SSR-safe) ─────────────────────────────────────
// Every entry point guards storage, so importing/calling on the server is safe
// (getSaved returns [], writers are no-ops). The store is only meaningful in the
// browser. The localStorage getter itself throws
// SecurityError when site data is blocked, so the check goes through
// safeLocalStorage rather than reading the property bare.
function hasStorage(): boolean {
  return safeLocalStorage() !== null;
}

// A list type is now free text (built-in OR custom), so any non-empty, sanely
// bounded string is valid for the localStorage store. This keeps custom lists
// (story 33) round-tripping through the signed-out fallback too.
const MAX_LIST_TYPE = 60;
export function cleanListType(value: unknown): ListType {
  return cleanText(value, MAX_LIST_TYPE);
}

function isListType(value: unknown): value is ListType {
  return typeof value === "string" && value.length > 0 && value.length <= MAX_LIST_TYPE;
}

// General store readers keep compatible rows and coerce missing or non-string
// timestamps to the epoch. Readers that must reject corrupt records use
// readSavedRecords() before this coercion.
function parse(data: unknown): SavedPub[] {
  if (!Array.isArray(data)) return [];
  const out: SavedPub[] = [];
  for (const item of data) {
    if (
      item &&
      typeof item === "object" &&
      typeof (item as SavedPub).venueId === "string" &&
      isListType((item as SavedPub).listType)
    ) {
      const row = item as SavedPub;
      out.push({
        venueId: row.venueId,
        listType: row.listType,
        note: typeof row.note === "string" ? row.note : undefined,
        savedAt: typeof row.savedAt === "string" ? row.savedAt : new Date(0).toISOString(),
      });
    }
  }
  return out;
}

function readSavedRecords(): unknown {
  if (!hasStorage()) return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function getSaved(): SavedPub[] {
  return parse(readSavedRecords());
}

function write(list: SavedPub[]): boolean {
  if (!hasStorage()) return false;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
    return true;
  } catch {
    // Storage full / disabled / private mode — the demo degrades silently.
    return false;
  }
}

function setSaved(
  aliases: ReadonlyMap<string, string> | null,
  venueId: string,
  listType: ListType,
  wanted: boolean,
  note?: string,
): boolean {
  const canonical = (id: string) => aliases?.get(id) ?? id;
  const current = getSaved();
  const held = (entry: SavedPub) =>
    entry.listType === listType && canonical(entry.venueId) === canonical(venueId);
  if (current.some(held) === wanted) return false;
  return write(
    wanted
      ? upsertSaved(current, {
          venueId,
          listType,
          note: note && note.trim() ? note.trim() : undefined,
          savedAt: new Date().toISOString(),
        })
      : current.filter((entry) => !held(entry)),
  );
}

/**
 * The same saves, each under the id its venue carries now. A venue whose id was
 * merged or superseded keeps one save per list, never two, so the "Saved only"
 * filter, the sheet's toggle and the profile list all see one save for it.
 * Pure: the first save per (venue, list) wins.
 */
export function canonicalizeSaved(
  list: readonly SavedPub[],
  canonical: (venueId: string) => string,
): SavedPub[] {
  const seen = new Set<string>();
  const next: SavedPub[] = [];
  for (const entry of list) {
    const venueId = canonical(entry.venueId);
    const key = savedKey(venueId, entry.listType);
    if (seen.has(key)) continue;
    seen.add(key);
    next.push(venueId === entry.venueId ? entry : { ...entry, venueId });
  }
  return next;
}

/** Resolve stored aliases in memory. Reading never rewrites saved bytes. */
export function canonicalizeStoredSaved(canonical: (venueId: string) => string): SavedPub[] {
  return canonicalizeSaved(getSaved(), canonical);
}

export async function readCanonicalSaved(): Promise<SavedPub[]> {
  const aliases = await loadVenueAliasMap();
  return canonicalizeStoredSaved((venueId) => aliases.get(venueId) ?? venueId);
}

// ── Durable path (Supabase-backed, via the API) ──────────────────────────────

/**
 * The name a saved pub reads under when nothing can name it. The account store
 * answers the same words for an id the dataset no longer carries
 * (lib/savedPubsStore.ts). A list never shows a raw id.
 */
const SAVED_VENUE_FALLBACK_NAME = "A London venue";

// The public DTO shape the API returns (mirrors lib/savedPubsStore.ts SavedPubDTO).
// Kept here (not imported) so this client module never pulls in the server-only
// store (which touches `fs` via venueIndex).
export type SavedPubDTO = {
  venueId: string;
  venueName: string;
  venueMapUrl: Route;
  listType: ListType;
  note?: string;
  savedAt: string;
};

export type FollowedSavedListDTO = {
  ownerHandle: string;
  ownerProfileUrl: Route;
  listType: ListType;
  listUrl: Route;
  savedCount: number;
  followerCount: number;
  followedAt: string;
};

// Parse an untrusted API payload into clean DTOs. A bad shape yields [] — the
// caller then falls back to localStorage, never renders junk.
function parseDTOs(data: unknown): SavedPubDTO[] {
  if (!data || typeof data !== "object") return [];
  const saved = (data as { saved?: unknown }).saved;
  if (!Array.isArray(saved)) return [];
  const out: SavedPubDTO[] = [];
  for (const item of saved) {
    if (
      item &&
      typeof item === "object" &&
      typeof (item as SavedPubDTO).venueId === "string" &&
      isListType((item as SavedPubDTO).listType)
    ) {
      const row = item as SavedPubDTO;
      out.push({
        venueId: row.venueId,
        venueName:
          typeof row.venueName === "string" && row.venueName
            ? row.venueName
            : SAVED_VENUE_FALLBACK_NAME,
        venueMapUrl:
          typeof row.venueMapUrl === "string" && row.venueMapUrl
            ? // The server builds this field with venueMapUrl().
              (row.venueMapUrl as Route)
            : `/map?sel=${encodeURIComponent(row.venueId)}`,
        listType: row.listType,
        note: typeof row.note === "string" ? row.note : undefined,
        savedAt: typeof row.savedAt === "string" ? row.savedAt : new Date(0).toISOString(),
      });
    }
  }
  return out;
}

function positiveNumber(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

function parseFollowedLists(data: unknown): FollowedSavedListDTO[] {
  if (!data || typeof data !== "object") return [];
  const followedLists = (data as { followedLists?: unknown }).followedLists;
  if (!Array.isArray(followedLists)) return [];

  const out: FollowedSavedListDTO[] = [];
  for (const item of followedLists) {
    if (
      item &&
      typeof item === "object" &&
      typeof (item as FollowedSavedListDTO).ownerHandle === "string" &&
      isListType((item as FollowedSavedListDTO).listType)
    ) {
      const row = item as FollowedSavedListDTO;
      const ownerHandle = normalizeHandle(row.ownerHandle);
      const listType = cleanListType(row.listType);
      if (!ownerHandle || !isListType(listType)) continue;
      out.push({
        ownerHandle,
        ownerProfileUrl: profilePath(ownerHandle),
        listType,
        listUrl: savedListPath(ownerHandle, listType),
        savedCount: positiveNumber(row.savedCount),
        followerCount: positiveNumber(row.followerCount),
        followedAt:
          typeof row.followedAt === "string" ? row.followedAt : new Date(0).toISOString(),
      });
    }
  }
  return out;
}

// Group the durable DTOs by list type (newest-first within a group), reusing the
// pure grouping via the DTO's list/savedAt fields.
export function groupDTOsByList(list: readonly SavedPubDTO[]): Partial<Record<ListType, SavedPubDTO[]>> {
  const groups: Partial<Record<ListType, SavedPubDTO[]>> = {};
  for (const entry of list) {
    (groups[entry.listType] ??= []).push(entry);
  }
  for (const key of Object.keys(groups) as ListType[]) {
    groups[key]!.sort((a, b) => b.savedAt.localeCompare(a.savedAt));
  }
  return groups;
}

/**
 * Fetch a handle's durable saved pubs (server-resolved venue names). Returns the
 * flat DTO list, or null for a missing handle, failed request or invalid body.
 * Null does not confirm an empty list. Never throws.
 */
export async function fetchSavedForHandle(
  handle: string,
  signal?: AbortSignal,
): Promise<SavedPubDTO[] | null> {
  const h = handle.trim();
  if (!h) return null;
  try {
    const res = await authedFetch(
      `/api/saved-pubs?handle=${encodeURIComponent(h)}`,
      { signal },
      { requiresIdentity: true },
    );
    if (!res.ok) {
      discardBody(res);
      return null;
    }
    const body = await res.json();
    if (body?.status === "unavailable" || !Array.isArray(body?.saved)) return null;
    return parseDTOs(body);
  } catch {
    return null;
  }
}

export async function fetchFollowedListsForHandle(
  handle: string,
  signal?: AbortSignal,
): Promise<FollowedSavedListDTO[] | null> {
  const h = handle.trim();
  if (!h) return [];
  try {
    const res = await authedFetch(
      `/api/saved-pubs/list-follows?follower=${encodeURIComponent(h)}`,
      { signal },
      { requiresIdentity: true },
    );
    if (!res.ok) {
      discardBody(res);
      return null;
    }
    const body = await res.json();
    if (body?.status === "unavailable" || !Array.isArray(body?.followedLists)) return null;
    return parseFollowedLists(body);
  } catch {
    return null;
  }
}

async function confirmPubSave(handle: string, venueId: string, listType: string, signal: AbortSignal) {
  try {
    const { response, body } = await authedActionJson("/api/saved-pubs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "ensureSaved", handle, venueId, listType }),
    }, { requiresIdentity: true });
    if (response.ok) return parseDTOs(body);
    if (response.status < 500) return null;
  } catch { /* The server may have saved the pub before the reply was lost. */ }
  return signal.aborted ? null : fetchSavedForHandle(handle, signal);
}

export async function ensurePubSaved(
  { handle, venueId, listType, kind }: { handle: string; venueId: string; listType: string; kind?: VenueKind },
  signal: AbortSignal,
  currentAccount: () => boolean,
): Promise<string[] | null> {
  const rows = await confirmPubSave(handle, venueId, listType, signal);
  const lists = rows?.filter(row => row.venueId === venueId).map(row => row.listType);
  if (!currentAccount() || !lists?.includes(listType)) return null;
  const aliases = await loadVenueAliasMap();
  if (!currentAccount() || !isListTypeEligibleForVenue(listType, kind)) return null;
  setSaved(aliases, venueId, listType, true);
  notifySavedPubs();
  if (listType === BEEN_HERE_LIST) emitBeenHereChanged();
  return lists;
}

/**
 * Set membership through the API when a handle exists, mirroring the change into
 * localStorage so a later signed-out read still reflects it, and returning the
 * fresh DTO list. With no handle (or on any failure) it updates the local store
 * only and returns null. With no handle the caller reads the local view; with a
 * handle, null means the press is unconfirmed. Never throws.
 * Send the same choice to both stores. A second tab can still show a removed pub.
 */
export async function toggleSaveDurable(
  handle: string,
  venueId: string,
  listType: ListType,
  note?: string,
  venueKind?: VenueKind,
  wanted = true,
): Promise<SavedPubDTO[] | null> {
  const cleanedListType = cleanListType(listType);
  if (
    !cleanedListType ||
    !isListTypeEligibleForVenue(cleanedListType, venueKind)
  ) {
    return null;
  }
  const { signal, currentAccount } = captureSaveAccount();
  if (!currentAccount()) return null;
  const aliases = await loadVenueAliasMap();
  if (!currentAccount()) return null;
  if (setSaved(aliases, venueId, cleanedListType, wanted, note)) notifySavedPubs();
  const h = handle.trim();
  if (!h || !currentAccount()) return null;
  try {
    const res = await authedFetch("/api/saved-pubs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal,
      body: JSON.stringify({ handle: h, venueId, listType: cleanedListType, note, wanted }),
    }, { requiresIdentity: true });
    if (!res.ok) {
      discardBody(res);
      return null;
    }
    const body = await res.json();
    if (body?.status === "unavailable" || !Array.isArray(body?.saved)) return null;
    if (!currentAccount()) return null;
    // The account now holds the change, so a reader of it can read again.
    notifySavedPubs();
    return parseDTOs(body);
  } catch {
    return null;
  }
}
