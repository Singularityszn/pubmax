// Durable saved-pub LISTS for a handle (cc_plan2 §5).
//   GET  ?handle=<handle>  (or ?actor=<anonId>)  → { saved: SavedPubDTO[] }
//   POST { handle, venueId, listType, note }      → { saved: SavedPubDTO[] }  (toggles)
//   POST { handle, action: "ensureSaved", venueId, listType } (signed-in, add only)
//   POST { handle, action: "carryBeenHere", venueIds }
//        → { saved, carried, refused }  (adds to "Been here", signed in only)
//
// A save is filed under a handle. The durable store keys saves by the profile_id
// of a row that already exists (public.saved_pubs, see lib/savedPubsStore.ts)
// and does not mint one. The response DTOs carry the resolved venue NAME and
// "open on the map" url (server-side via lib/venueIndex) so
// the profile never renders a raw "venue-…" id.
//
// Store choice is the usual seam: Supabase when configured, process-memory
// otherwise.

import { publicApiError, publicApiErrorFromStatus } from "@/lib/apiError";
import { jsonNoStore } from "@/lib/apiResponses";
import { boundedJson, RequestBodyTooLargeError, requireJsonObject } from "@/lib/boundedRequest.server";
import { resolveMessageHandle } from "@/lib/messageAuth";
import { normalizeHandle } from "@/lib/profiles";
import { callerOwnedWithdrawnHandle, gateHandleAction, gateHasVerifiedActor } from "@/lib/profileOwnership";
import { profileStore } from "@/lib/profileStore";
import { isLimited } from "@/lib/pintDrops";
import { isBuiltInListType, isListTypeEligibleForVenue } from "@/lib/savedListPolicy";
import {
  BEEN_HERE_CARRY_ACTION,
  BEEN_HERE_CARRY_MAX,
  BEEN_HERE_LIST,
  parseBeenHereVenueIds,
} from "@/lib/beenHere";
import { assertServerEnv } from "@/lib/serverEnv";
import {
  cleanListType,
  cleanNote,
  savedListsStore,
  savedPubsStore,
} from "@/lib/savedPubsStore";
import { clientIp, hashActor, hashIp, isSupabaseConfigured } from "@/lib/supabase";
import { readString } from "@/lib/textClean";
import { resolveVenue } from "@/lib/venueIndex";
import { checkInBeenHere } from "@/lib/checkInBeenHere.server";

assertServerEnv();

// venue ids are content-hashed (e.g. "venue-1ufn31x"); cap and trim, never trust
// the raw client length.
const MAX_VENUE_ID = 64;

const SAVE_HANDLE_LIMIT = 8;
const SAVE_ACTOR_LIMIT = 8;
const SAVE_RATE_WINDOW_MS = 60_000;
const LIST_HANDLE_LIMIT = 8;
const LIST_ACTOR_LIMIT = 8;
const LIST_RATE_WINDOW_MS = 60_000;

export async function GET(request: Request): Promise<Response> {
  const params = new URL(request.url).searchParams;
  const handle = normalizeHandle(params.get("handle") ?? "");
  const actor = readString(params.get("actor"));

  // ?lists=1 → the handle's custom list menu (story 33). Built-ins are known to
  // the client; this returns only the handle's OWN custom lists.
  let ownHandle: string | undefined;
  try {
    ownHandle = await callerOwnedWithdrawnHandle(request, handle);
  } catch {
    return savedListsUnavailable();
  }
  if (params.get("lists")) {
    const lists = handle ? await savedListsStore(ownHandle).listCustom(handle) : [];
    if (!lists) return savedListsUnavailable();
    return jsonNoStore({ lists }, { status: 200 });
  }

  // Nothing to key on → an empty (but valid) list, so the page still renders.
  if (!handle && !actor) return jsonNoStore({ saved: [] }, { status: 200 });

  const read = await savedPubsStore(ownHandle).readSaved({
    handle: handle || undefined,
    actorHash: actor ? hashActor(actor) : undefined,
  });
  if (read.status === "unavailable") return savedListsUnavailable();
  return jsonNoStore({ saved: read.rows }, { status: 200 });
}

function savedListsUnavailable(): Response {
  return publicApiError("Saved lists are unavailable right now.", "STORE_UNAVAILABLE", 503, { retryable: true });
}

export async function POST(request: Request): Promise<Response> {
  const addressKey = `saved-pubs-ip:${hashIp(clientIp(request))}`;
  if (await isLimited(addressKey, addressKey, 120, 60_000)) return publicApiError("Too many saves, slow down.", "RATE_LIMITED", 429, { retryable: true });
  let body: Record<string, unknown>;
  try {
    body = requireJsonObject(await boundedJson(request));
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) return publicApiError("Request body is too large.", "PAYLOAD_TOO_LARGE", 413);
    return publicApiError("Malformed request body.", "MALFORMED_REQUEST", 400);
  }

  const handle = await resolveMessageHandle(request, readString(body.handle));
  if (!handle) return publicApiError("Add a contributor handle.", "INVALID_REQUEST", 400);

  const adding = body.action === "ensureSaved";
  if (adding && normalizeHandle(readString(body.handle) ?? "") !== handle) {
    return publicApiError("Your account changed. Choose the list again.", "INVALID_REQUEST", 409);
  }
  const ownership = await gateHandleAction(request, handle, undefined, { requireAccountOwner: adding });
  if (!ownership.allowed) {
    return publicApiErrorFromStatus(ownership.error, ownership.status);
  }

  // A durable save hangs off a profile row. A signed-in author's row was
  // created, owned, by the gate. An anonymous save may only use a row that
  // already exists: minting one would leave it unowned, and an unowned row is
  // frozen against the account that later claims the handle. Keyless dev keeps
  // the memory store, which has no profile row to mint.
  if (isSupabaseConfigured() && !gateHasVerifiedActor(ownership)) {
    let existing;
    try {
      existing = await profileStore().getByHandle(ownership.handle);
    } catch {
      return publicApiError("Profile storage is unavailable.", "STORE_UNAVAILABLE", 503, {
        retryable: true,
      });
    }
    if (!existing) return publicApiError("Profile not found.", "NOT_FOUND", 404);
  }

  // createList action (story 33): register a custom list name for this handle so
  // it appears in the pick-UI before it has any saves. Rate-limited like saves.
  if (readString(body.action) === "createList") {
    const name = cleanListType(body.name ?? body.listType);
    if (!name) return publicApiError("Add a list name.", "INVALID_REQUEST", 400);
    const lists = await registerList(request, ownership.handle, name);
    if (lists instanceof Response) return lists;
    return jsonNoStore({ lists }, { status: 200 });
  }

  if (readString(body.action) === BEEN_HERE_CARRY_ACTION) {
    return carryBeenHere(request, ownership, body.venueIds);
  }

  if (body.action === "nearbyCheckIn") {
    if (await savesLimited(request, ownership.handle)) return tooManySaves();
    try {
      const result = await checkInBeenHere(ownership.callerUserId ?? "", ownership.handle, body.venueId, body.location);
      if (!result.ok) return publicApiErrorFromStatus(result.error, result.status);
      return jsonNoStore({ checkedIn: true }, { status: 200 });
    } catch {
      return publicApiError("Couldn't save that check-in. Try again.", "STORE_UNAVAILABLE", 503, { retryable: true });
    }
  }

  const venueId = (readString(body.venueId) ?? "").slice(0, MAX_VENUE_ID);
  if (!venueId) return publicApiError("Choose a venue.", "INVALID_REQUEST", 400);

  const listType = cleanListType(body.listType);
  if (!listType) {
    return publicApiError("Add a list name.", "INVALID_REQUEST", 400);
  }
  const venue = await resolveVenue(venueId);
  if (!isListTypeEligibleForVenue(listType, venue?.kind)) {
    return publicApiError("Choose a list that matches this venue.", "INVALID_REQUEST", 400);
  }

  // Note is untrusted free text: strip HTML/control chars and cap length.
  const note = cleanNote(body.note);

  if (await savesLimited(request, ownership.handle)) return tooManySaves();

  if (adding) {
    if (!venue || venueId !== body.venueId) return publicApiError("Choose a venue.", "INVALID_REQUEST", 400);
    return ensureSaved(request, ownership, venue.id, listType);
  }

  const toggled = await savedPubsStore().toggleSaved({
    handle: ownership.handle,
    venueId,
    listType,
    ...(note ? { note } : {}),
  });
  if (toggled.status === "unavailable") return savedListsUnavailable();
  return jsonNoStore({ saved: toggled.rows }, { status: 200 });
}

async function registerList(request: Request, handle: string, name: string) {
  const actor = hashIp(clientIp(request));
  if (await isLimited(`lists:${handle}`, `lists:${handle}`, LIST_HANDLE_LIMIT, LIST_RATE_WINDOW_MS) ||
      await isLimited(`lists:${actor}`, `lists:${actor}`, LIST_ACTOR_LIMIT, LIST_RATE_WINDOW_MS)) {
    return publicApiError("Too many lists, slow down.", "RATE_LIMITED", 429, { retryable: true });
  }
  return (await savedListsStore().createList(handle, name)) ?? savedListsUnavailable();
}

async function ensureSaved(
  request: Request,
  { handle, callerUserId }: { handle: string; callerUserId: string | null },
  venueId: string,
  listType: string,
): Promise<Response> {
  const profile = await profileStore().getByHandle(handle).catch(() => null);
  if (!callerUserId || profile?.userId !== callerUserId) return savedListsUnavailable();
  if (!isBuiltInListType(listType)) {
    const lists = await registerList(request, handle, listType);
    if (lists instanceof Response) return lists;
    if (!lists.includes(listType)) return savedListsUnavailable();
  }
  // Opening an email twice or retrying a lost response must never undo a bookmark.
  const store = savedPubsStore(handle);
  const { outcome } = await store.ensureSaved({ profileId: profile.id, handle, venueId, listType });
  if (outcome === "unavailable") return savedListsUnavailable();
  const read = await store.readSaved({ handle });
  return read.status === "ready" ? jsonNoStore({ saved: read.rows }) : savedListsUnavailable();
}

function tooManySaves(): Response {
  return publicApiError("Too many saves, slow down.", "RATE_LIMITED", 429, { retryable: true });
}

// Rate-limit per handle AND per actor (two independent budgets). The handle
// cap stops one profile flooding; the actor cap stops one device spamming
// across handles. True when either budget is exhausted.
async function savesLimited(request: Request, handle: string): Promise<boolean> {
  const actorHash = hashIp(clientIp(request));
  return (
    (await isLimited(`saved:${handle}`, `saved:${handle}`, SAVE_HANDLE_LIMIT, SAVE_RATE_WINDOW_MS)) ||
    (await isLimited(`saved:${actorHash}`, `saved:${actorHash}`, SAVE_ACTOR_LIMIT, SAVE_RATE_WINDOW_MS))
  );
}

// carryBeenHere (lib/beenHere.ts): the first-run card's taps, moved to the
// signed-in account in ONE request, so a dozen taps spend one save from the
// budget above rather than meeting its per-minute cap. It ADDS and never
// toggles (ensureSaved), so a repeat after a lost answer cannot take a pub
// back off. Only "Been here" is reachable through it, and only for a verified
// account: the taps belong to a person, and the demo path has no person.
// `carried` and `refused` echo the ids as they were sent, so the device can
// clear exactly what this answer settled.
async function carryBeenHere(
  request: Request,
  ownership: { handle: string; callerUserId: string | null },
  rawVenueIds: unknown,
): Promise<Response> {
  if (!ownership.callerUserId?.trim()) {
    return publicApiError("Sign in to keep these on your account.", "UNAUTHENTICATED", 401);
  }
  const venueIds = parseBeenHereVenueIds(rawVenueIds);
  if (!venueIds) {
    return publicApiError(`Send between 1 and ${BEEN_HERE_CARRY_MAX} pubs.`, "INVALID_REQUEST", 400);
  }
  if (await savesLimited(request, ownership.handle)) return tooManySaves();

  let profileId: string;
  try {
    profileId = (await profileStore().getByHandle(ownership.handle))?.id ?? "";
  } catch {
    return publicApiError("Profile storage is unavailable.", "STORE_UNAVAILABLE", 503, {
      retryable: true,
    });
  }
  if (!profileId) return publicApiError("Profile not found.", "NOT_FOUND", 404);

  const carried: string[] = [];
  const refused: string[] = [];
  const store = savedPubsStore();
  for (const venueId of venueIds) {
    const venue = await resolveVenue(venueId);
    if (!venue || !isListTypeEligibleForVenue(BEEN_HERE_LIST, venue.kind)) {
      refused.push(venueId);
      continue;
    }
    const { outcome } = await store.ensureSaved({
      profileId,
      handle: ownership.handle,
      venueId,
      listType: BEEN_HERE_LIST,
    });
    // Nothing is lost: every add is idempotent, so the device keeps its set
    // and asks again on the next visit.
    if (outcome === "unavailable") return savedListsUnavailable();
    carried.push(venueId);
  }
  const read = await savedPubsStore(ownership.handle).readSaved({ handle: ownership.handle });
  if (read.status === "unavailable") return savedListsUnavailable();
  return jsonNoStore({ saved: read.rows, carried, refused }, { status: 200 });
}
