import "server-only";

// The three passport reads behind /api/profiles/[handle]/been, /overlap and
// /taste. The rules live in lib/profilePassport.ts; this module only answers
// "who is asking" and "what is stored", and every store sits behind a
// dependency so the visibility matrix is proved without a database.
//
// Identity comes from the bearer, never from a query parameter. Access and
// completeness follow the passport rule in
// docs/rules/lib-saves-nudges-rounds-reports-and-pub-pal.md.

import { accountIsPrivate } from "@/lib/accountVisibility";
import { BEEN_HERE_LIST } from "@/lib/beenHere";
import { listEnabledCities } from "@/lib/cities";
import { diaryStore } from "@/lib/diaryStore";
import { isMutual, resolveFollowRelation } from "@/lib/followRelation";
import { followStore, type FollowStore } from "@/lib/followStore";
import { loadHistoricPubs } from "@/lib/historic";
import { getNightAreasForCity } from "@/lib/nightAreas";
import { nightProfileStore } from "@/lib/nightProfileStore";
import type { ViewerContext } from "@/lib/pintDropShared";
import { resolveViewerContextFromRequest } from "@/lib/pintDropViewer";
import { pintDropsStore } from "@/lib/pintDropsStore";
import { checkedCallerUserId, handleWithdrawnFromCaller } from "@/lib/profileOwnership";
import {
  aggregateBeen,
  beenSourcesFor,
  buildTasteFacts,
  compareBeen,
  passportAccess,
  passportDay,
  sharedTopFive,
  sharedWantToTry,
  type BeenCompare,
  type BeenSighting,
  type ComparedVenue,
  type MapPoint,
  type BeenVenue,
  type PassportAccess,
  type PassportRelation,
  type PassportVenue,
  type RankedVenue,
  type TasteFact,
} from "@/lib/profilePassport";
import { normalizeHandle } from "@/lib/profiles";
import { profileStore, type ProfileRecord, type ProfileStore } from "@/lib/profileStore";
import { isLiveMutualOrThrow } from "@/lib/socialMutual.server";
import { socialPubRankingStore } from "@/lib/socialPubRankingStore";
import { socialPubRankingEntries } from "@/lib/socialPubRankings";
import { selectStore } from "@/lib/storeBackend";
import { storedVenueName } from "@/lib/storedVenueRef";
import { WANT_TO_VISIT_LIST } from "@/lib/savedListPolicy";
import { savedPubsStore } from "@/lib/savedPubsStore";
import { requireSupabaseAdmin } from "@/lib/supabase";
import { requireVenueAliasResolver } from "@/lib/venueAliases";
import { resolveStoredVenue } from "@/lib/venueIndex";
import { wantedStore } from "@/lib/wantedStore";

export type PassportRankedRow = RankedVenue & { updatedAt: string };
type PassportNightProfile = { patch: string | null };
type PassportVenueFacts = { name: string; borough: string | null; point?: MapPoint | null };

export type PassportDeps = {
  verifyCaller(request: Request): Promise<string | null>;
  profiles: Pick<ProfileStore, "getByHandle" | "getByUserId">;
  follows: Pick<FollowStore, "isFollowing">;
  liveMutual(viewer: ProfileRecord, ownerHandle: string): Promise<boolean>;
  /** A withdrawn handle reads as an unknown one, except to its owner. */
  withdrawn(request: Request, handle: string): Promise<boolean>;
  /** The drop store's own reader context for this request. */
  dropViewer(request: Request): Promise<ViewerContext | undefined>;
  diary(ownerUserId: string): Promise<BeenSighting[]>;
  drops(authorHandle: string, viewer: ViewerContext | undefined): Promise<Array<{ venueId: string; drink: string; createdAt: string }>>;
  /**
   * Every venue the author has a drop at that this viewer may read. Complete,
   * where the dated timeline above stops at its cap, so the Been comparison
   * never calls a shared pub "only you" because an old drop fell off.
   */
  dropVenueIds(authorHandle: string, viewer: ViewerContext | undefined): Promise<string[]>;
  /**
   * Every venue the author has a drop at, their anonymous drops included. The
   * author's own side only: the read above leaves anonymous drops out even
   * for their author.
   */
  ownDropVenueIds(authorHandle: string): Promise<string[]>;
  plans(ownerUserId: string): Promise<BeenSighting[]>;
  /** Open Pubs to try rows; a pending paste has an empty venue id. */
  wanted(profileId: string): Promise<PassportVenue[]>;
  /** The "Want to Visit" saved list, the one the venue sheet's bookmark fills. */
  wantToVisit(ownerHandle: string): Promise<PassportVenue[]>;
  /**
   * The owner's own "Been here" saved list (lib/beenHere.ts).
   * Never read this source for anybody else.
   * `savedAt` records the tick time, not a visit day. Passport visit dates
   * stay unknown.
   */
  beenHere(ownerHandle: string): Promise<Array<PassportVenue & { savedAt?: string }>>;
  rankings(profileId: string): Promise<PassportRankedRow[]>;
  nightProfile(ownerUserId: string): Promise<PassportNightProfile | null>;
  venue(venueId: string): Promise<PassportVenueFacts | null>;
  heritageDateLabel(venueId: string): Promise<string | null>;
  /**
   * The alias map as one function: a stored venue id to the id it names now.
   * A merged or superseded id and its successor are one pub, so every count,
   * ranking and intersection runs on the current id. The stores keep the id
   * each row was written under.
   */
  venueAliases(): Promise<(venueId: string) => string>;
};

type PassportFailure = { ok: false; status: 403 | 404 | 503; code: string; error: string };
export type PassportResult<T> = { ok: true; body: T } | PassportFailure;

export type BeenBody = {
  access: "full" | "shared";
  status: "ready" | "degraded";
  count: number;
  venues: BeenVenue[];
  /**
   * Pubs on the Want to Visit list and open Pubs to try rows, each pub once,
   * or null when either read failed and the body is degraded.
   */
  wantToTryCount: number | null;
  /** The owner's own Night Profile line. Never sent to anybody else. */
  cover: { patch: string | null } | null;
};

export type OverlapBody = {
  topFive: PassportVenue[];
  wantToTry: PassportVenue[];
  /** Null when either Been list reached its limit: a short list would say "only you" wrongly. */
  been: BeenCompare<ComparedVenue> | null;
};
export type TasteBody = { facts: TasteFact[] };
export type RankedBody = { ranked: RankedVenue[] };

const NOT_FOUND: PassportFailure = { ok: false, status: 404, code: "NOT_FOUND", error: "No profile with that handle." };
const PRIVATE: PassportFailure = { ok: false, status: 403, code: "PRIVATE_ACCOUNT", error: "This account is private." };
const MATES_ONLY: PassportFailure = { ok: false, status: 403, code: "MATES_ONLY", error: "Only mates see this." };
const OWNER_ONLY: PassportFailure = { ok: false, status: 403, code: "OWNER_ONLY", error: "Only the owner sees this." };
const UNAVAILABLE: PassportFailure = { ok: false, status: 503, code: "STORE_UNAVAILABLE", error: "This is unavailable right now." };

type Viewer = { relation: PassportRelation; viewerProfile: ProfileRecord | null };

/** Who is asking. A failed check is unavailable, never a stranger: it would refuse a reader it could not check. */
async function resolveViewer(
  request: Request,
  profile: ProfileRecord,
  deps: PassportDeps,
): Promise<({ ok: true } & Viewer) | PassportFailure> {
  try {
    const viewerUserId = (await deps.verifyCaller(request))?.trim() || null;
    if (!viewerUserId) return { ok: true, relation: "stranger", viewerProfile: null };
    const owner = profile.userId?.trim() || null;
    if (owner && owner === viewerUserId) return { ok: true, relation: "owner", viewerProfile: profile };
    const viewerProfile = await deps.profiles.getByUserId(viewerUserId);
    const viewerHandle = normalizeHandle(viewerProfile?.handle ?? "");
    if (!viewerProfile || !viewerHandle || viewerProfile.tombstonedAt) {
      return { ok: true, relation: "stranger", viewerProfile: null };
    }
    const [viewerFollowing, followsViewer] = await Promise.all([
      deps.follows.isFollowing(viewerHandle, profile.handle),
      deps.follows.isFollowing(profile.handle, viewerHandle),
    ]);
    const relation = isMutual(resolveFollowRelation({ viewerFollowing, followsViewer })) ? "mate" : "stranger";
    return { ok: true, relation, viewerProfile };
  } catch {
    return UNAVAILABLE;
  }
}

async function loadProfile(
  request: Request,
  rawHandle: string,
  deps: PassportDeps,
): Promise<{ ok: true; profile: ProfileRecord } | PassportFailure> {
  const handle = normalizeHandle(rawHandle);
  if (!handle) return NOT_FOUND;
  try {
    if (await deps.withdrawn(request, handle)) return NOT_FOUND;
    const profile = await deps.profiles.getByHandle(handle);
    if (!profile || profile.tombstonedAt) return NOT_FOUND;
    return { ok: true, profile };
  } catch {
    return UNAVAILABLE;
  }
}

async function settle<T>(read: () => Promise<T>, fallback: T): Promise<{ value: T; failed: boolean }> {
  try {
    return { value: await read(), failed: false };
  } catch {
    return { value: fallback, failed: true };
  }
}

/** Hosted PostgREST answers at most this many rows to one request, without an error. */
const POSTGREST_ROW_CAP = 1000;

/**
 * A source read that reached its limit. Its rows are real, so the Been list
 * keeps them, but there may be more, so nothing compares against them.
 */
export class CappedRead<T> extends Error {
  constructor(readonly rows: T[]) {
    super("The read reached its limit.");
  }
}

/** Like settle, but a capped read keeps its rows and says it may be short. */
async function settleRows<T>(read: () => Promise<T[]>): Promise<{ value: T[]; failed: boolean; capped: boolean }> {
  try {
    return { value: await read(), failed: false, capped: false };
  } catch (error) {
    if (error instanceof CappedRead) return { value: error.rows as T[], failed: false, capped: true };
    return { value: [], failed: true, capped: false };
  }
}

async function dropSightings(
  request: Request,
  profile: ProfileRecord,
  relation: PassportRelation,
  deps: PassportDeps,
): Promise<Array<{ venueId: string; drink: string; createdAt: string }>> {
  // The owner reads their own drops as themselves; anybody else reads them as
  // the drop store would let them on any public surface.
  const viewer = relation === "owner" ? { handle: profile.handle } : await deps.dropViewer(request);
  return deps.drops(profile.handle, viewer);
}

const identity = (venueId: string) => venueId;

/** The alias map, or the identity when it cannot be read. */
async function canonicalizer(deps: Pick<PassportDeps, "venueAliases">): Promise<(venueId: string) => string> {
  try {
    return await deps.venueAliases();
  } catch {
    return identity;
  }
}

function onCurrentIds<T extends { venueId: string }>(rows: readonly T[], canonical: (venueId: string) => string): T[] {
  return rows.map((row) => (row.venueId ? { ...row, venueId: canonical(row.venueId) } : row));
}

/**
 * A ranked list on current ids, one row per pub at its best place. A pub
 * ranked under an old id and under its current id is one pub, so only the
 * better-placed row stays (review P3b, PR 2402).
 */
function rankedOnCurrentIds(rows: readonly PassportRankedRow[], canonical: (venueId: string) => string): PassportRankedRow[] {
  const seen = new Set<string>();
  return onCurrentIds(rows, canonical)
    .sort((a, b) => a.place - b.place)
    .filter((row) => {
      if (seen.has(row.venueId)) return false;
      seen.add(row.venueId);
      return true;
    });
}

async function named(sightings: BeenSighting[], deps: Pick<PassportDeps, "venue">): Promise<BeenSighting[]> {
  return Promise.all(
    sightings.map(async (sighting) => {
      if (sighting.venueName) return sighting;
      const venue = await deps.venue(sighting.venueId).catch(() => null);
      return { ...sighting, venueName: venue?.name ?? "" };
    }),
  );
}

type BeenRecords = {
  diary: BeenSighting[];
  drops: ReadonlyArray<{ venueId: string; createdAt: string }>;
  plans: BeenSighting[];
  beenHere: PassportVenue[];
};

/**
 * Fold the passport's Been list onto current venue ids, counting each pub once.
 */
async function foldBeenVenues(
  records: BeenRecords,
  canonical: (venueId: string) => string,
  deps: Pick<PassportDeps, "venue">,
): Promise<BeenVenue[]> {
  const dropRows: BeenSighting[] = records.drops.map((drop) => ({
    venueId: drop.venueId,
    venueName: "",
    date: drop.createdAt,
    source: "pint_drop",
  }));
  // A Been here row carries no day, and is never given one.
  const beenHereRows: BeenSighting[] = records.beenHere.map((venue) => ({
    venueId: venue.venueId,
    venueName: venue.venueName,
    date: "",
    source: "been_here",
  }));
  return aggregateBeen(
    await named(onCurrentIds([...records.diary, ...dropRows, ...records.plans, ...beenHereRows], canonical), deps),
  );
}

type BeenFold = {
  venues: BeenVenue[];
  degraded: boolean;
  /** False when a source reached its limit, so the list may be short. */
  complete: boolean;
};

/**
 * Every source one access may read for one profile, folded into its Been list
 * on current venue ids. `degraded` says a source could not be read, so the
 * list may be short.
 */
async function foldBeen(
  request: Request,
  profile: ProfileRecord,
  relation: PassportRelation,
  access: PassportAccess,
  deps: PassportDeps,
): Promise<BeenFold> {
  const sources = beenSourcesFor(access);
  const userId = profile.userId?.trim() || "";
  const none = <T>() => settleRows<T>(async () => []);
  const [diary, drops, plans, beenHere, canonical] = await Promise.all([
    sources.includes("diary") && userId ? settleRows(() => deps.diary(userId)) : none<BeenSighting>(),
    settle(() => dropSightings(request, profile, relation, deps), []),
    sources.includes("plan") && userId ? settleRows(() => deps.plans(userId)) : none<BeenSighting>(),
    sources.includes("been_here") ? settleRows(() => deps.beenHere(profile.handle)) : none<PassportVenue>(),
    canonicalizer(deps),
  ]);

  const venues = await foldBeenVenues(
    { diary: diary.value, drops: drops.value, plans: plans.value, beenHere: beenHere.value },
    canonical,
    deps,
  );
  return {
    venues,
    degraded: diary.failed || drops.failed || plans.failed || beenHere.failed,
    complete: !diary.capped && !plans.capped && !beenHere.capped,
  };
}

/** GET /api/profiles/[handle]/been */
export async function readPassportBeen(
  request: Request,
  rawHandle: string,
  deps: PassportDeps = defaultPassportDeps(),
): Promise<PassportResult<BeenBody>> {
  const loaded = await loadProfile(request, rawHandle, deps);
  if (!loaded.ok) return loaded;
  const { profile } = loaded;
  const viewer = await resolveViewer(request, profile, deps);
  if (!viewer.ok) return viewer;
  const { relation } = viewer;
  const access = passportAccess("been", relation, accountIsPrivate(profile.visibility));
  if (access === "none") return PRIVATE;
  const userId = profile.userId?.trim() || "";

  const [been, wanted, wantToVisit, canonical, night] = await Promise.all([
    foldBeen(request, profile, relation, access, deps),
    settle(() => deps.wanted(profile.id), [] as PassportVenue[]),
    settle(() => deps.wantToVisit(profile.handle), [] as PassportVenue[]),
    canonicalizer(deps),
    access === "full" && userId ? settle(() => deps.nightProfile(userId), null) : settle(async () => null, null),
  ]);
  const wantedFailed = wanted.failed || wantToVisit.failed;
  return {
    ok: true,
    body: {
      access,
      status: been.degraded || wantedFailed || night.failed ? "degraded" : "ready",
      count: been.venues.length,
      venues: been.venues,
      wantToTryCount: wantedFailed ? null : countPubs(onCurrentIds([...wanted.value, ...wantToVisit.value], canonical)),
      cover:
        access === "full"
          ? { patch: night.value?.patch ?? null }
          : null,
    },
  };
}

/** Each pub once. A pending paste names no pub yet, so each one counts alone. */
function countPubs(rows: readonly PassportVenue[]): number {
  const pending = rows.filter((row) => !row.venueId).length;
  return pending + new Set(rows.map((row) => row.venueId).filter(Boolean)).size;
}

async function rankedWithNames(profileId: string, deps: PassportDeps): Promise<PassportRankedRow[]> {
  return deps.rankings(profileId);
}

/**
 * One side of the comparison: the folded Been list plus every venue the
 * complete drop read names, on current ids. Null when a source reached its
 * limit. Throws when a source failed.
 */
async function comparedSide(
  request: Request,
  profile: ProfileRecord,
  relation: PassportRelation,
  access: PassportAccess,
  deps: PassportDeps,
): Promise<PassportVenue[] | null> {
  const viewer = relation === "owner" ? { handle: profile.handle } : await deps.dropViewer(request);
  // A mate's context with no mutuals lost its friends graph, so friends-only
  // drops would be missing from this side without an error.
  if (relation !== "owner" && !viewer?.mutualHandles) throw new Error("The friends graph could not be read.");
  const [fold, dropIds, aliases] = await Promise.all([
    foldBeen(request, profile, relation, access, deps),
    settle(
      () => (relation === "owner" ? deps.ownDropVenueIds(profile.handle) : deps.dropVenueIds(profile.handle, viewer)),
      [] as string[],
    ),
    settle(() => deps.venueAliases(), identity),
  ]);
  // The dated drop timeline is capped, but the complete drop read below
  // covers its venues, so only the other sources decide completeness. A failed
  // source throws, so the comparison says it could not check. A capped one
  // compares nothing.
  if (fold.degraded || dropIds.failed || aliases.failed) throw new Error("A Been source could not be read.");
  if (!fold.complete) return null;
  const canonical = aliases.value;
  const known = new Set(fold.venues.map((venue) => venue.venueId));
  const missing = [...new Set(dropIds.value.map(canonical))].filter((venueId) => venueId && !known.has(venueId));
  const named = await Promise.all(
    missing.map(async (venueId) => ({ venueId, venueName: (await deps.venue(venueId).catch(() => null))?.name ?? "" })),
  );
  return [...fold.venues, ...named];
}

/**
 * The viewer's whole Been list next to the mate's shared one, each pub with
 * the point the venue index gives it. A pub the index cannot place keeps its
 * row and gets no pin.
 */
async function beenComparison(
  request: Request,
  viewerProfile: ProfileRecord,
  profile: ProfileRecord,
  relation: PassportRelation,
  deps: PassportDeps,
): Promise<BeenCompare<ComparedVenue> | null> {
  const [mine, theirs] = await Promise.all([
    comparedSide(request, viewerProfile, "owner", "full", deps),
    comparedSide(request, profile, relation, passportAccess("been", relation, accountIsPrivate(profile.visibility)), deps),
  ]);
  if (!mine || !theirs) return null;
  const split = compareBeen(mine, theirs);
  const points = new Map<string, MapPoint | null>();
  await Promise.all(
    [...split.both, ...split.onlyYou, ...split.onlyThem].map(async ({ venueId }) => {
      const facts = await deps.venue(venueId).catch(() => null);
      points.set(venueId, facts?.point ?? null);
    }),
  );
  const placed = (list: PassportVenue[]) => list.map((venue) => ({ ...venue, point: points.get(venue.venueId) ?? null }));
  return { both: placed(split.both), onlyYou: placed(split.onlyYou), onlyThem: placed(split.onlyThem) };
}

/** GET /api/profiles/[handle]/overlap */
export async function readPassportOverlap(
  request: Request,
  rawHandle: string,
  deps: PassportDeps = defaultPassportDeps(),
): Promise<PassportResult<OverlapBody>> {
  const loaded = await loadProfile(request, rawHandle, deps);
  if (!loaded.ok) return loaded;
  const { profile } = loaded;
  const viewer = await resolveViewer(request, profile, deps);
  if (!viewer.ok) return viewer;
  const { relation, viewerProfile } = viewer;
  if (passportAccess("overlap", relation, accountIsPrivate(profile.visibility)) === "none" || !viewerProfile) {
    return MATES_ONLY;
  }
  try {
    if (!(await deps.liveMutual(viewerProfile, profile.handle))) return MATES_ONLY;
  } catch {
    return UNAVAILABLE;
  }
  try {
    const [mineRanked, theirsRanked, mineWanted, theirsWanted, canonical, been] = await Promise.all([
      rankedWithNames(viewerProfile.id, deps),
      rankedWithNames(profile.id, deps),
      deps.wanted(viewerProfile.id),
      deps.wanted(profile.id),
      canonicalizer(deps),
      beenComparison(request, viewerProfile, profile, relation, deps),
    ]);
    return {
      ok: true,
      body: {
        topFive: sharedTopFive(rankedOnCurrentIds(mineRanked, canonical), rankedOnCurrentIds(theirsRanked, canonical)),
        wantToTry: sharedWantToTry(onCurrentIds(mineWanted, canonical), onCurrentIds(theirsWanted, canonical)),
        been,
      },
    };
  } catch {
    return UNAVAILABLE;
  }
}

/** GET /api/profiles/[handle]/taste */
export async function readPassportTaste(
  request: Request,
  rawHandle: string,
  deps: PassportDeps = defaultPassportDeps(),
): Promise<PassportResult<TasteBody>> {
  const loaded = await loadProfile(request, rawHandle, deps);
  if (!loaded.ok) return loaded;
  const { profile } = loaded;
  const viewer = await resolveViewer(request, profile, deps);
  if (!viewer.ok) return viewer;
  const { relation } = viewer;
  if (passportAccess("taste", relation, accountIsPrivate(profile.visibility)) === "none") return OWNER_ONLY;

  const [drops, ranked, canonical] = await Promise.all([
    settle(() => dropSightings(request, profile, relation, deps), []),
    settle(() => rankedWithNames(profile.id, deps), [] as PassportRankedRow[]),
    canonicalizer(deps),
  ]);
  // A missing source would hide a fact that is stored, so the card says it could not check.
  if (drops.failed || ranked.failed) return UNAVAILABLE;
  const topFive = rankedOnCurrentIds(ranked.value, canonical).slice(0, 5);
  const enriched = await Promise.all(
    topFive.map(async (row) => {
      const [venue, dateLabel] = await Promise.all([
        deps.venue(row.venueId).catch(() => null),
        deps.heritageDateLabel(row.venueId).catch(() => null),
      ]);
      return { ...row, borough: venue?.borough ?? null, dateLabel };
    }),
  );
  const facts = buildTasteFacts({
    drinks: drops.value.map((drop) => ({ drink: drop.drink, date: drop.createdAt })),
    ranked: enriched,
  });
  return { ok: true, body: { facts } };
}

/** The owner's own list, for the top-ten share. Owner only. */
export async function readPassportRanked(
  request: Request,
  rawHandle: string,
  deps: PassportDeps = defaultPassportDeps(),
): Promise<PassportResult<RankedBody>> {
  const loaded = await loadProfile(request, rawHandle, deps);
  if (!loaded.ok) return loaded;
  const viewer = await resolveViewer(request, loaded.profile, deps);
  if (!viewer.ok) return viewer;
  if (viewer.relation !== "owner") return OWNER_ONLY;
  try {
    const rows = await rankedWithNames(loaded.profile.id, deps);
    return {
      ok: true,
      body: { ranked: rows.map(({ venueId, venueName, place }) => ({ venueId, venueName, place })) },
    };
  } catch {
    return UNAVAILABLE;
  }
}

// ── The real stores ─────────────────────────────────────────────────────────

type PlanSightingsReader = (ownerUserId: string) => Promise<BeenSighting[]>;

// The memory plan store keeps no account index, so a keyless demo has no
// completed plans to fold in. That is the honest answer for a process that
// forgets its plans on restart.
const memoryPlanSightings: PlanSightingsReader = async () => [];

/** Where a finished plan has a check-in, the same rule as its recap. A planned stop alone is not a visit. */
async function checkedInStops(
  db: ReturnType<typeof requireSupabaseAdmin>,
  completions: ReadonlyArray<{ plan_id: string; route_revision: number | null; qualifying_arrival_stop_position: number | null }>,
): Promise<(stop: { plan_id: string; position: number; venue_id: string }) => boolean> {
  const revision = new Map(completions.map((row) => [row.plan_id, row.route_revision ?? 1]));
  const places = new Set<string>();
  for (const row of completions) {
    if (row.qualifying_arrival_stop_position !== null) places.add(`${row.plan_id}:${row.qualifying_arrival_stop_position}`);
  }
  let after: string | undefined;
  for (;;) {
    let query = db.from("plan_actions").select("id, plan_id, stop_position, venue_id, route_revision")
      .in("plan_id", [...revision.keys()]).eq("type", "arrived").order("id", { ascending: true }).limit(500);
    if (after) query = query.gt("id", after);
    const { data, error } = await query;
    if (error) throw new Error(error.message);
    if (!data?.length) break;
    for (const row of data) {
      // The route can change during a night, so a check-in counts only for the pub it was made at.
      if (row.venue_id) places.add(`${row.plan_id}:${row.stop_position}:${row.venue_id}`);
      else if ((row.route_revision ?? 1) === revision.get(row.plan_id)) places.add(`${row.plan_id}:${row.stop_position}`);
    }
    const nextId = data[data.length - 1]!.id;
    if (!nextId || (after && nextId <= after)) throw new Error("Owner plan check-ins did not advance");
    after = nextId;
  }
  return (stop) => places.has(`${stop.plan_id}:${stop.position}`) || places.has(`${stop.plan_id}:${stop.position}:${stop.venue_id}`);
}

const supabasePlanSightings: PlanSightingsReader = async (ownerUserId) => {
  const db = requireSupabaseAdmin();
  const planIds = new Set<string>();
  let afterSeat: string | undefined;
  for (;;) {
    let query = db.from("plan_crew_members").select("id, plan_id")
      .eq("user_id", ownerUserId).order("id", { ascending: true }).limit(500);
    if (afterSeat) query = query.gt("id", afterSeat);
    const { data, error } = await query;
    if (error) throw new Error(error.message);
    if (!data?.length) break;
    for (const row of data) planIds.add(row.plan_id);
    const nextId = data[data.length - 1]!.id;
    if (!nextId || (afterSeat && nextId <= afterSeat)) throw new Error("Owner plan seats did not advance");
    afterSeat = nextId;
  }
  let afterPlan: string | undefined;
  for (;;) {
    let query = db.from("plans").select("id")
      .eq("owner_user_id", ownerUserId).order("id", { ascending: true }).limit(500);
    if (afterPlan) query = query.gt("id", afterPlan);
    const { data, error } = await query;
    if (error) throw new Error(error.message);
    if (!data?.length) break;
    for (const row of data) planIds.add(row.id);
    const nextId = data[data.length - 1]!.id;
    if (!nextId || (afterPlan && nextId <= afterPlan)) throw new Error("Owner plans did not advance");
    afterPlan = nextId;
  }
  const sightings: BeenSighting[] = [];
  const ids = [...planIds];
  for (let offset = 0; offset < ids.length; offset += 100) {
    const done = await db.from("plan_completions")
      .select("plan_id, completed_at, route_revision, qualifying_arrival_stop_position", { count: "exact" }).in("plan_id", ids.slice(offset, offset + 100));
    if (done.error) throw new Error(done.error.message);
    if (!done.data || done.count !== done.data.length) throw new Error("Incomplete plan completions");
    const completedAt = new Map(done.data.map((row) => [row.plan_id, row.completed_at]));
    if (!completedAt.size) continue;
    const checkedIn = await checkedInStops(db, done.data);
    let afterStop: number | undefined;
    for (;;) {
      let query = db.from("plan_stops").select("id, plan_id, venue_id, venue_name, position")
        .in("plan_id", [...completedAt.keys()]).order("id", { ascending: true }).limit(500);
      if (afterStop !== undefined) query = query.gt("id", afterStop);
      const { data, error } = await query;
      if (error) throw new Error(error.message);
      if (!data?.length) break;
      sightings.push(...data.filter(checkedIn).map((row) => ({
        venueId: row.venue_id,
        venueName: row.venue_name ?? "",
        date: passportDay(completedAt.get(row.plan_id) ?? ""),
        source: "plan" as const,
      })));
      const nextId = data[data.length - 1]!.id;
      if (afterStop !== undefined && nextId <= afterStop) throw new Error("Owner plan stops did not advance");
      afterStop = nextId;
    }
  }
  return sightings;
};

async function venueFacts(venueId: string): Promise<PassportVenueFacts | null> {
  const venue = await resolveStoredVenue(venueId);
  if (!venue) return null;
  // A retired pub keeps its name but is never drawn on a map.
  const placed = !("retired" in venue && venue.retired) && Number.isFinite(venue.lng) && Number.isFinite(venue.lat);
  return { name: storedVenueName(venue), borough: venue.borough || null, point: placed ? [venue.lng, venue.lat] : null };
}

export function defaultPassportDeps(): PassportDeps {
  return {
    verifyCaller: checkedCallerUserId,
    profiles: profileStore(),
    follows: followStore(),
    liveMutual: (viewer, ownerHandle) => isLiveMutualOrThrow({ profileId: viewer.id, handle: viewer.handle }, ownerHandle),
    withdrawn: handleWithdrawnFromCaller,
    dropViewer: (request) => resolveViewerContextFromRequest(request),
    async diary(ownerUserId) {
      const result = await diaryStore().listForOwner(ownerUserId);
      if (result.status === "degraded") throw new Error("diary degraded");
      const rows = result.entries.map((entry) => ({
        venueId: entry.venueId,
        venueName: entry.venueName,
        date: entry.visitedOn,
        source: "diary" as const,
      }));
      if (rows.length >= POSTGREST_ROW_CAP) throw new CappedRead(rows);
      return rows;
    },
    async dropVenueIds(authorHandle, viewer) {
      const venues = await Promise.all(listEnabledCities().map((city) =>
        pintDropsStore().listVisibleAuthorVenueIds(authorHandle, viewer, city.id),
      ));
      return [...new Set(venues.flat())];
    },
    async ownDropVenueIds(authorHandle) {
      const venues = await Promise.all(listEnabledCities().map((city) =>
        pintDropsStore().listOwnVenueIds(authorHandle, city.id),
      ));
      return [...new Set(venues.flat())];
    },
    async drops(authorHandle, viewer) {
      const drops = await pintDropsStore().listVisible(undefined, viewer, authorHandle);
      const key = normalizeHandle(authorHandle);
      return drops
        .filter((drop) => normalizeHandle(drop.handle ?? "") === key && drop.venueId)
        .map((drop) => ({ venueId: drop.venueId, drink: drop.drink ?? "", createdAt: drop.createdAt }));
    },
    plans: (ownerUserId) => selectStore(memoryPlanSightings, supabasePlanSightings)(ownerUserId),
    async wanted(profileId) {
      const result = await wantedStore().listOpenForOwner(`profile:${profileId}`);
      if (result.status === "degraded") throw new Error("wanted degraded");
      return result.wanteds.map((row) => ({ venueId: row.venueId, venueName: row.venueName }));
    },
    async wantToVisit(ownerHandle) {
      const read = await savedPubsStore(ownerHandle).readSaved({ handle: ownerHandle });
      if (read.status !== "ready") throw new Error("saved lists unavailable");
      return read.rows
        .filter((row) => row.listType === WANT_TO_VISIT_LIST)
        .map((row) => ({ venueId: row.venueId, venueName: row.venueName }));
    },
    async beenHere(ownerHandle) {
      // The owner reads their own list, so a withdrawn handle is still theirs.
      const read = await savedPubsStore(ownerHandle).readSaved({ handle: ownerHandle });
      if (read.status !== "ready") throw new Error("saved lists unavailable");
      const rows = read.rows
        .filter((row) => row.listType === BEEN_HERE_LIST)
        .map((row) => ({ venueId: row.venueId, venueName: row.venueName, savedAt: row.savedAt }));
      // The read holds every saved list, so a full answer may hide Been rows.
      if (read.rows.length >= POSTGREST_ROW_CAP) throw new CappedRead(rows);
      return rows;
    },
    async rankings(profileId) {
      const rows = await socialPubRankingStore().read({ profileId });
      const names = new Map<string, string>();
      await Promise.all(
        rows.map(async (row) => {
          const venue = await venueFacts(row.venueId).catch(() => null);
          if (venue) names.set(row.venueId, venue.name);
        }),
      );
      const updated = new Map(rows.map((row) => [row.venueId, row.updatedAt]));
      return socialPubRankingEntries(rows, names).map((entry) => ({
        venueId: entry.venueId,
        venueName: entry.venueName ?? "",
        place: entry.place,
        updatedAt: updated.get(entry.venueId) ?? "",
      }));
    },
    async nightProfile(ownerUserId) {
      const profile = await nightProfileStore().get(ownerUserId);
      if (!profile) return null;
      const area = profile.context.nightArea;
      const patch = area
        ? getNightAreasForCity(profile.cityId).find((entry) => entry.slug === area)?.name ?? null
        : null;
      // Only the patch. `budgetLimitPence` is the per-person budget for a
      // whole route, never a price for one pint, so the passport prints no
      // pint figure from it (captain decision, PR 2402).
      return { patch };
    },
    venue: venueFacts,
    async venueAliases() {
      // Unread alias files would treat a merged pub's two ids as two pubs.
      return (await requireVenueAliasResolver()).canonical;
    },
    async heritageDateLabel(venueId) {
      const pubs = await loadHistoricPubs();
      const pub = pubs.find((entry) => entry.venueId === venueId);
      return pub?.dateLabel?.trim() || null;
    },
  };
}
