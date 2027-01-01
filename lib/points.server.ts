import "server-only";

// The points read: a person's own records, counted by lib/points.ts.
//
// Failed record reads contribute zero. A failed record, district, challenge
// or alias read marks the answer degraded, including the identity fallback for
// aliases.

import { callerUserId } from "@/lib/authServer";
import {
  buildChallengeSet,
  challengeOfTheMonthAt,
  challengeProgress,
  type ChallengeSet,
} from "@/lib/challenges";
import { DAY_MS } from "@/lib/dayMs";
import { londonDayKey } from "@/lib/londonHour";
import { londonWeekOfDay } from "@/lib/londonWeek";
import { getCity } from "@/lib/cities";
import { readPlanActivityDates, type PlanActivityDates } from "@/lib/planPoints.server";
import { socialPostStore } from "@/lib/socialPostStore";
import { pintDropsStore } from "@/lib/pintDropsStore";
import { readPriceAwards, type PriceAward } from "@/lib/pricePoints.server";
import {
  buildPointsBreakdown,
  cappedDailyCount,
  finishedDistricts,
  finishedLetterAreas,
  londonDistricts,
  PRICE_POINTS_EACH,
  type PointsBreakdown,
  type PointsStanding,
  type BoardPricePoints,
} from "@/lib/points";
import {
  defaultPassportDeps,
  type PassportDeps,
  type PassportResult,
} from "@/lib/profilePassport.server";
import { normalizeHandle } from "@/lib/profiles";
import { publicOwnedImageUrl, type ProfileRecord } from "@/lib/profileStore";
import { ratingsStore } from "@/lib/ratingsStore";
import { loadVenueAliasResolver } from "@/lib/venueAliases";
import { venueCorrectionsStore } from "@/lib/venueCorrectionsStore";
import { readCityVenueIndex, type IndexedVenue } from "@/lib/venueIndex";
import { venueSubmissionStore } from "@/lib/venueSubmissionStore";

/** One of the owner's own Pint Drops, as the points read needs it. */
type PointsDrop = { id?: string; venueId: string; createdAt: string; priced: boolean; checked: boolean; isPublic?: boolean };

export type PointsDeps = Pick<
  PassportDeps,
  "verifyCaller" | "profiles" | "withdrawn" | "venueAliases"
> & {
  /** The owner's own drops, read as the owner. */
  drops(ownerHandle: string): Promise<PointsDrop[]>;
  priceAwards?(profileId: string): Promise<ReadonlyMap<string, PriceAward> | null>;
  /** Pubs the owner sent in that a person accepted. */
  addedPubs(ownerUserId: string): Promise<number>;
  /** Fixes the owner sent that a person resolved. */
  fixedPubs(ownerUserId: string): Promise<number>;
  drinkReviews(ownerHandle: string): Promise<number>;
  pubReviews(ownerHandle: string): Promise<number>;
  /** When each approved memory was posted. */
  memories(profileId: string, scope: MemoryScope): Promise<string[]>;
  planActivity(userId: string, scope: MemoryScope): Promise<PlanActivityDates>;
  /** The pubs we list in each London postcode district. */
  londonDistricts(): Promise<ReadonlyMap<string, readonly string[]>>;
  /** Every challenge's targets, from the pubs we list in London. */
  challenges(): Promise<ChallengeSet>;
};

export type MemoryScope = "self" | "mutual" | "other";

type PointsOwner = Pick<ProfileRecord, "handle"> & Partial<ProfileRecord>;

async function settle<T>(read: () => Promise<T>, fallback: T): Promise<{ value: T; failed: boolean }> {
  try {
    return { value: await read(), failed: false };
  } catch {
    return { value: fallback, failed: true };
  }
}

const none = <T>(value: T) => settle(async () => value, value);

function loggedAt(value: string | undefined): string | null {
  if (!value || !(Date.parse(value) > 0)) return null;
  return new Date(value).toISOString();
}

export function firstLoggedDates(
  rows: ReadonlyArray<{ venueId: string; date: string | null }>,
  canonical: (venueId: string) => string,
): (venueId: string) => string | null {
  const first = new Map<string, string | null>();
  for (const row of rows) {
    const id = canonical(row.venueId);
    const held = first.get(id);
    if (held === null) continue;
    first.set(id, row.date === null ? null : held && held < row.date ? held : row.date);
  }
  return (venueId) => first.get(venueId) ?? null;
}

/** The owner's points and level, from their own records. */
export async function readPointsBreakdown(
  owner: PointsOwner,
  deps: PointsDeps = defaultPointsDeps(),
): Promise<PointsBreakdown> {
  return (await readPointsRecords(owner, deps)).breakdown;
}

/** A standing, and the owner's proven visits by canonical venue id. */
export type PointsStandingWithVisits = PointsStanding & { visited: ReadonlySet<string> };

/** The owner's standing and the pubs it counted. Leagues colour their map from these. */
export async function readPointsStandingWithVisits(
  owner: PointsOwner,
  deps: PointsDeps = defaultPointsDeps(),
  scope: MemoryScope = "self",
): Promise<PointsStandingWithVisits> {
  const { breakdown, visited } = await readPointsRecords(owner, deps, scope);
  return { status: breakdown.status, total: breakdown.total, level: breakdown.level, visited };
}

function profilePoints(owner: PointsOwner, userId: string, handle: string) {
  return {
    account: Number(Boolean(userId)),
    handle: Number(Boolean(handle)),
    displayName: Number(Boolean(owner.displayName?.trim())),
    profilePicture: Number(Boolean(publicOwnedImageUrl(owner as ProfileRecord, "avatar"))),
    coverPicture: Number(Boolean(publicOwnedImageUrl(owner as ProfileRecord, "cover"))),
    homeCity: Number(Boolean(owner.homeCity?.trim())),
    bio: Number(Boolean(owner.bio?.trim())),
    favouriteDrink: Number(Boolean(owner.favouriteDrink?.trim())),
    interests: Number(Boolean(owner.interests?.trim())),
    workplace: Number(Boolean(owner.workplace?.trim())),
  };
}

function priceScores(
  priced: PointsDrop[],
  awards: { failed: boolean; value: ReadonlyMap<string, PriceAward> | null },
  boardTime?: number,
) {
  const priceTotals = { priceLogged: 0, priceChecked: 0 };
  const today = boardTime === undefined ? null : londonDayKey(boardTime);
  const pricePoints = today && !awards.failed ? { week: 0, month: 0 } : undefined;
  if (!awards.failed && (pricePoints || awards.value?.size)) {
    for (const drop of priced) {
      const award = drop.id ? awards.value?.get(drop.id) : undefined;
      const loggedPoints = award?.logged ?? PRICE_POINTS_EACH.priceLogged;
      const checkedPoints = award?.checked ?? (drop.checked ? PRICE_POINTS_EACH.priceChecked : 0);
      priceTotals.priceLogged += loggedPoints;
      priceTotals.priceChecked += checkedPoints;
      // A dated score would identify recent activity, so only public prices count.
      if (!drop.isPublic || !pricePoints || !today || boardTime === undefined) continue;
      const at = Date.parse(drop.createdAt);
      if (!Number.isFinite(at) || at > boardTime || at < boardTime - 32 * DAY_MS) continue;
      const day = londonDayKey(at);
      if (londonWeekOfDay(day) === londonWeekOfDay(today)) pricePoints.week += loggedPoints + checkedPoints;
      if (day.slice(0, 7) === today.slice(0, 7)) pricePoints.month += loggedPoints + checkedPoints;
    }
  }
  return { priceTotals: awards.failed || awards.value?.size ? priceTotals : undefined, pricePoints };
}

async function readPointsRecords(
  owner: PointsOwner,
  deps: PointsDeps,
  scope: MemoryScope = "self",
  boardTime?: number,
): Promise<{ breakdown: PointsBreakdown; visited: ReadonlySet<string>; pricePoints?: BoardPricePoints }> {
  const handle = normalizeHandle(owner.handle);
  const userId = owner.userId?.trim() || "";
  const readDrops = handle ? settle(() => deps.drops(handle), [] as PointsDrop[]) : none([] as PointsDrop[]);
  const readAwards = owner.id && deps.priceAwards ? deps.priceAwards.bind(null, owner.id) : null;
  const noPlans: PlanActivityDates = { hosted: [], joined: [] };
  const [drops, added, fixed, reviews, districts, challengeSet, canonical, awards, pubReviews, memories, planActivity] = await Promise.all([
    readDrops,
    userId ? settle(() => deps.addedPubs(userId), 0) : none(0),
    userId ? settle(() => deps.fixedPubs(userId), 0) : none(0),
    handle ? settle(() => deps.drinkReviews(handle), 0) : none(0),
    settle(() => deps.londonDistricts(), new Map<string, readonly string[]>() as ReadonlyMap<string, readonly string[]>),
    settle(() => deps.challenges(), new Map() as ChallengeSet),
    settle(() => deps.venueAliases(), (venueId: string) => venueId),
    readAwards ? readDrops.then(() => settle(readAwards, null)) : none(null),
    handle ? settle(() => deps.pubReviews(handle), 0) : none(0),
    owner.id ? settle(() => deps.memories(owner.id!, scope), [] as string[]) : none([] as string[]),
    userId ? settle(() => deps.planActivity(userId, scope), noPlans) : none(noPlans),
  ]);

  // Client location claims cannot establish presence, including previously stored check-ins.
  const proof = drops.value.map((drop) => ({ venueId: drop.venueId, date: loggedAt(drop.createdAt) }));
  const visited = new Set(canonical.failed ? [] : proof.map((row) => canonical.value(row.venueId)).filter(Boolean));
  const finished = finishedDistricts(districts.value, visited);
  const priced = drops.value.filter((drop) => drop.priced);
  const degraded = [drops, added, fixed, reviews, districts, challengeSet, canonical, awards, pubReviews, memories, planActivity].some((read) => read.failed);
  const completeHistory = [drops, canonical].every((read) => !read.failed);
  const logged = firstLoggedDates(proof, canonical.value);
  const challenges = challengeProgress(challengeSet.value, visited, completeHistory ? logged : () => null);
  const { priceTotals, pricePoints } = priceScores(priced, awards, drops.failed ? undefined : boardTime);

  const breakdown = buildPointsBreakdown(
    {
      ...profilePoints(owner, userId, handle),
      memory: cappedDailyCount(memories.value),
      pubReview: pubReviews.value,
      planHosted: cappedDailyCount(planActivity.value.hosted),
      planJoined: cappedDailyCount(planActivity.value.joined),
      been: visited.size,
      priceLogged: priced.length,
      drinkReview: reviews.value,
      priceChecked: priced.filter((drop) => drop.checked).length,
      district: finished.length,
      letterArea: finishedLetterAreas(districts.value, finished).length,
      pubAdded: added.value,
      pubFixed: fixed.value,
      challenge: challenges.filter((challenge) => challenge.finished).length,
      challengeDoubled: challenges.filter((challenge) => challenge.doubled).length,
    },
    finished,
    degraded ? "degraded" : "ready",
    { progress: challenges, ofTheMonth: challengeOfTheMonthAt(new Date()) },
    priceTotals,
  );
  return { breakdown, visited, pricePoints };
}

export async function readPointsStanding(
  owner: PointsOwner,
  deps: PointsDeps = defaultPointsDeps(),
  scope: MemoryScope = "self",
  boardTime?: number,
): Promise<PointsStanding & { pricePoints?: BoardPricePoints }> {
  const { breakdown: { status, total, level }, pricePoints } = await readPointsRecords(owner, deps, scope, boardTime);
  return { status, total, level, ...(pricePoints ? { pricePoints } : {}) };
}

type PointsFailure = Extract<PassportResult<never>, { ok: false }>;

const NOT_FOUND: PointsFailure = { ok: false, status: 404, code: "NOT_FOUND", error: "No profile with that handle." };
const OWNER_ONLY: PointsFailure = { ok: false, status: 403, code: "OWNER_ONLY", error: "Only the owner sees this." };
const UNAVAILABLE: PointsFailure = {
  ok: false,
  status: 503,
  code: "STORE_UNAVAILABLE",
  error: "This isn't working right now. Try again.",
};

/** GET /api/profiles/[handle]/points: the owner's own breakdown, and nobody else's. */
export async function readProfilePoints(
  request: Request,
  rawHandle: string,
  deps: PointsDeps = defaultPointsDeps(),
): Promise<PassportResult<PointsBreakdown>> {
  const handle = normalizeHandle(rawHandle);
  if (!handle) return NOT_FOUND;
  let profile: ProfileRecord | null;
  try {
    if (await deps.withdrawn(request, handle)) return NOT_FOUND;
    profile = await deps.profiles.getByHandle(handle);
  } catch {
    return UNAVAILABLE;
  }
  if (!profile || profile.tombstonedAt) return NOT_FOUND;
  let caller: string | null;
  try {
    caller = (await deps.verifyCaller(request))?.trim() || null;
  } catch {
    caller = null;
  }
  const owner = profile.userId?.trim() || null;
  if (!caller || !owner || caller !== owner) return OWNER_ONLY;
  return { ok: true, body: await readPointsBreakdown(profile, deps) };
}

// ── The real stores ─────────────────────────────────────────────────────────

function londonIndexRead<T>(build: (index: Map<string, IndexedVenue>) => T): () => Promise<T> {
  const byIndex = new WeakMap<Map<string, IndexedVenue>, T>();
  return async () => {
    const index = await readCityVenueIndex(getCity("london"));
    if (!index) throw new Error("London venues unavailable");
    if (byIndex.has(index)) return byIndex.get(index)!;
    const built = build(index);
    byIndex.set(index, built);
    return built;
  };
}

const londonVenues = (index: Map<string, IndexedVenue>) =>
  [...index.values()].map(({ slimVenue }) => ({
    id: slimVenue.id,
    name: slimVenue.name,
    sourceName: slimVenue.sourceName,
    lat: slimVenue.lat,
    lng: slimVenue.lng,
    kind: slimVenue.kind,
    borough: slimVenue.borough,
    searchText: slimVenue.filterHints?.searchText,
  }));

/** The pubs we list in each London postcode district, by venue id. Throws when London is unavailable. */
export const readLondonDistrictPubs = londonIndexRead((index) => londonDistricts(londonVenues(index)));
export const readChallengeSet = londonIndexRead((index) => buildChallengeSet(londonVenues(index)));

function defaultPointsDeps(): PointsDeps {
  const passport = defaultPassportDeps();
  return {
    verifyCaller: callerUserId,
    profiles: passport.profiles,
    withdrawn: passport.withdrawn,
    venueAliases: async () => {
      const aliases = await loadVenueAliasResolver();
      if (aliases.status === "unavailable") throw new Error("Venue aliases unavailable");
      return aliases.canonical;
    },
    async drops(ownerHandle) {
      const key = normalizeHandle(ownerHandle);
      const drops = await pintDropsStore().listOwnContributions(key);
      return drops.map((drop) => {
        const priced = typeof drop.priceGbp === "number" && Number.isFinite(drop.priceGbp);
        return {
          id: drop.id,
          venueId: drop.venueId,
          createdAt: drop.createdAt,
          priced,
          isPublic: drop.isPublic,
          checked: priced && (drop.priceEvidence === "receipt" || Boolean(drop.confirmation)),
        };
      });
    },
    priceAwards: readPriceAwards,
    addedPubs: (ownerUserId) => venueSubmissionStore().countAcceptedForOwner(ownerUserId),
    fixedPubs: (ownerUserId) => venueCorrectionsStore().countResolvedForOwner(ownerUserId),
    drinkReviews: (ownerHandle) => ratingsStore().countDrinkReviews(ownerHandle),
    pubReviews: (ownerHandle) => ratingsStore().countPubReviews(ownerHandle),
    memories: (profileId, scope) => socialPostStore().approvedMemoryDates(profileId, scope),
    planActivity: readPlanActivityDates,
    londonDistricts: readLondonDistrictPubs,
    challenges: readChallengeSet,
  };
}
