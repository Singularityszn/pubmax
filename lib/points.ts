// Points and levels: what a person's own records earn, and the level a total
// reaches. Fixed values and levels live here. Current price awards come from
// the ledger described in docs/rules/lib-prices-trust-and-drinks.md#price-points.
//
// A PURE LEAF. It imports no store and no React. lib/points.server.ts reads
// the records; this module only counts them.

import type { ChallengeId, ChallengeProgress } from "@/lib/challenges";
import { LONDON_BOROUGH_NAMES } from "@/lib/londonBoroughNames.mjs";
import { londonDayKey } from "@/lib/londonHour";
import type { Badge } from "@/lib/profiles";

/** Historical scoring for drops without a ledger record. */
export const PRICE_POINTS_EACH = { priceLogged: 5, priceChecked: 10 } as const;

const POINTS_EACH = {
  account: 1,
  handle: 1,
  displayName: 1,
  profilePicture: 1,
  coverPicture: 1,
  homeCity: 1,
  bio: 1,
  favouriteDrink: 1,
  interests: 1,
  workplace: 1,
  memory: 1,
  pubReview: 1,
  planHosted: 1,
  planJoined: 1,
  /** A distinct pub backed by the owner's Pint Drop. */
  been: 5,
  /** A Pint Drop with a price. */
  priceLogged: PRICE_POINTS_EACH.priceLogged,
  drinkReview: 5,
  /** A price a bill check or a second drinker confirmed. On top of priceLogged. */
  priceChecked: PRICE_POINTS_EACH.priceChecked,
  /** A London postcode district where you have been to every pub we list. */
  district: 50,
  letterArea: 1000,
  /** A pub you sent in that a person accepted. */
  pubAdded: 20,
  /** A fix to a pub's details that a person resolved. */
  pubFixed: 5,
  /** A finished challenge (lib/challenges.ts). */
  challenge: 500,
  /** A challenge finished inside a month it was the challenge of the month. On top of challenge. */
  challengeDoubled: 500,
} as const;

export type PointsLineKey = keyof typeof POINTS_EACH;

/** The four ways to earn the Board leads with, at their real values. */
export const BOARD_EARN_RULES = [
  { key: "priceLogged", points: POINTS_EACH.priceLogged, label: "Log a price" },
  { key: "priceChecked", points: POINTS_EACH.priceChecked, label: "Price checked" },
  { key: "been", points: POINTS_EACH.been, label: "New pub proven" },
  { key: "district", points: POINTS_EACH.district, label: "Postcode finished" },
] as const satisfies readonly { key: PointsLineKey; points: number; label: string }[];

/** One-time points for the account and what is on the profile now. */
export const PROFILE_LINE_KEYS = [
  "account", "handle", "displayName", "profilePicture", "coverPicture",
  "homeCity", "bio", "favouriteDrink", "interests", "workplace",
] as const satisfies readonly PointsLineKey[];

const LINE_ORDER: readonly PointsLineKey[] = [
  "priceLogged",
  "priceChecked",
  "been",
  "memory",
  "pubReview",
  "drinkReview",
  "planHosted",
  "planJoined",
  "district",
  "letterArea",
  "pubAdded",
  "pubFixed",
  "challenge",
  "challengeDoubled",
  ...PROFILE_LINE_KEYS,
];

/** Memories, hosted Plans and joined Plans each earn on at most this many records a London day. */
const ACTIVITY_DAILY_CAP = 5;

/** How many of these record dates earn, at most ACTIVITY_DAILY_CAP on one London day. */
export function cappedDailyCount(dates: readonly string[]): number {
  const perDay = new Map<string, number>();
  for (const date of dates) {
    const at = Date.parse(date);
    if (!Number.isFinite(at)) continue;
    const day = londonDayKey(at);
    perDay.set(day, (perDay.get(day) ?? 0) + 1);
  }
  return [...perDay.values()].reduce((total, count) => total + Math.min(count, ACTIVITY_DAILY_CAP), 0);
}

type PointsLine = { key: PointsLineKey; count: number; each: number | null; points: number };

/** Only the owner's complete points read and the Passport's London stamps feed these badges. */
export function discoveryBadgeCollection(lines: readonly PointsLine[], areas: readonly string[]) {
  const pubs = lines.find((line) => line.key === "been")?.count ?? 0;
  const prices = lines.find((line) => line.key === "priceLogged")?.count ?? 0;
  const stamped = LONDON_BOROUGH_NAMES.filter((name) => areas.includes(name)).length;
  const badges = [
    { id: "pub-explorer", label: "Pub explorer", description: "Left a Pint Drop at five different pubs.", earned: pubs >= 5 },
    { id: "across-town", label: "Across town", description: "Filled three squares on your Borough bingo card.", earned: stamped >= 3 },
    { id: "price-scout", label: "Price scout", description: "Logged your first price.", earned: prices >= 1 },
  ] as const satisfies readonly Badge[];
  return badges;
}

export function discoveryBadges(lines: readonly PointsLine[], areas: readonly string[]) {
  return discoveryBadgeCollection(lines, areas).filter((badge) => badge.earned);
}

export type PointsBreakdown = {
  /** Read health from readPointsBreakdown (lib/points.server.ts). */
  status: "ready" | "degraded";
  total: number;
  level: number;
  /** The total this level starts at. */
  levelFloor: number;
  /** The total the next level starts at, or null at the top level. */
  nextLevelAt: number | null;
  lines: PointsLine[];
  /** The finished London postcode districts, in order. */
  districts: string[];
  challenges: ChallengeProgress[];
  /** The challenge of the month at the time of the read. */
  challengeOfTheMonth: ChallengeId | null;
};

export type BoardPricePoints = { week: number; month: number };

export type PointsStanding = Pick<PointsBreakdown, "status" | "total" | "level">;

// ── Levels ──────────────────────────────────────────────────────────────────

/** The total each level starts at. Level 1 starts at 0. */
const LEVEL_FLOORS = [0, 50, 150, 300, 500, 800, 1200, 1700, 2400, 3200, 4200, 5500, 7000, 9000, 12000] as const;

function levelFor(total: number): { level: number; floor: number; next: number | null } {
  const points = Number.isFinite(total) && total > 0 ? total : 0;
  let index = 0;
  while (index + 1 < LEVEL_FLOORS.length && points >= LEVEL_FLOORS[index + 1]!) index += 1;
  return { level: index + 1, floor: LEVEL_FLOORS[index]!, next: LEVEL_FLOORS[index + 1] ?? null };
}

export type PointsCounts = Record<PointsLineKey, number>;

export function buildPointsBreakdown(
  counts: PointsCounts,
  districts: readonly string[],
  status: PointsBreakdown["status"],
  challenges: { progress: readonly ChallengeProgress[]; ofTheMonth: ChallengeId | null } = {
    progress: [],
    ofTheMonth: null,
  },
  priceTotals?: Pick<PointsCounts, "priceLogged" | "priceChecked">,
): PointsBreakdown {
  const lines = LINE_ORDER.map((key) => {
    const count = Math.max(0, Math.floor(counts[key] || 0));
    if (priceTotals && (key === "priceLogged" || key === "priceChecked")) {
      return { key, count, each: null, points: priceTotals[key] };
    }
    return { key, count, each: POINTS_EACH[key], points: count * POINTS_EACH[key] };
  });
  const total = lines.reduce((sum, line) => sum + line.points, 0);
  const { level, floor, next } = levelFor(total);
  return {
    status,
    total,
    level,
    levelFloor: floor,
    nextLevelAt: next,
    lines,
    districts: [...districts],
    challenges: [...challenges.progress],
    challengeOfTheMonth: challenges.ofTheMonth,
  };
}

// ── London postcode districts ───────────────────────────────────────────────

/** The London postal areas. An outer-London town postcode (CR, BR, KT…) is not one. */
const LONDON_AREAS: ReadonlySet<string> = new Set(["E", "EC", "N", "NW", "SE", "SW", "W", "WC"]);

const FULL_POSTCODE = /\b([a-z]{1,2})(\d{1,2})[a-z]?\s*\d[a-z]{2}\b/i;

/**
 * The London postcode district of the first full postcode in `text`, such as
 * "SE1" for "se1 9dd" and "W1" for "w1d 3aj", or null. A sub-district letter
 * folds into its district. Only a full postcode counts, so a stray "SW19" in a
 * name never places a pub.
 */
function londonPostcodeDistrict(text: string): string | null {
  const match = FULL_POSTCODE.exec(text ?? "");
  if (!match) return null;
  const area = match[1]!.toUpperCase();
  return LONDON_AREAS.has(area) ? `${area}${match[2]}` : null;
}

export type DistrictVenue = { id: string; kind?: string; searchText?: string };

/**
 * The pubs we list in each London postcode district, by venue id. Bars and
 * restaurants and pubs with no postcode on file are left out.
 */
export function londonDistricts(venues: readonly DistrictVenue[]): Map<string, string[]> {
  const byDistrict = new Map<string, string[]>();
  for (const venue of venues) {
    if (!venue.id || (venue.kind !== undefined && venue.kind !== "pub")) continue;
    const district = londonPostcodeDistrict(venue.searchText ?? "");
    if (!district) continue;
    const ids = byDistrict.get(district) ?? [];
    if (!ids.includes(venue.id)) ids.push(venue.id);
    byDistrict.set(district, ids);
  }
  return byDistrict;
}

/** The districts where every listed pub is in `visited`, in order. */
export function finishedDistricts(
  districts: ReadonlyMap<string, readonly string[]>,
  visited: ReadonlySet<string>,
): string[] {
  return [...districts]
    .filter(([, ids]) => ids.length > 0 && ids.every((id) => visited.has(id)))
    .map(([district]) => district)
    .sort((a, b) => a.localeCompare(b, "en-GB", { numeric: true }));
}

export function finishedLetterAreas(
  districts: ReadonlyMap<string, readonly string[]>,
  finished: readonly string[],
): string[] {
  const completed = new Set(finished);
  const areas = new Map<string, string[]>();
  for (const [district, ids] of districts) {
    if (!ids.length) continue;
    const area = /^[A-Z]+/.exec(district)?.[0];
    if (!area || !LONDON_AREAS.has(area)) continue;
    areas.set(area, [...(areas.get(area) ?? []), district]);
  }
  return [...areas]
    .filter(([, listed]) => listed.every((district) => completed.has(district)))
    .map(([area]) => area)
    .sort();
}

// ── Copy ────────────────────────────────────────────────────────────────────

export const POINTS_COPY = {
  kicker: "Points",
  lines: {
    account: "Account",
    handle: "Handle",
    displayName: "Name",
    profilePicture: "Profile picture",
    coverPicture: "Cover picture",
    homeCity: "Home city",
    bio: "Bio",
    favouriteDrink: "Favourite drink",
    interests: "Interests",
    workplace: "Workplace",
    memory: "Memories approved",
    pubReview: "Pubs rated",
    planHosted: "Plans hosted",
    planJoined: "Plans joined",
    been: "Pubs with a proven visit",
    priceLogged: "Prices you logged",
    drinkReview: "Drink reviews you logged",
    priceChecked: "Prices checked",
    district: "Postcode districts finished",
    letterArea: "Postcode letter areas finished",
    pubAdded: "Pubs you added",
    pubFixed: "Pub fixes",
    challenge: "Challenges finished",
    challengeDoubled: "Challenges of the month, doubled",
  } satisfies Record<PointsLineKey, string>,
  profile: "Profile",
  howTitle: "How points work",
  how: [
    "1 each for your account, handle and each profile field. Profile points reflect what is currently on your profile.",
    "1 for each pub you rate, each approved memory, and each Plan you host or join once it gets going. Memories, hosted Plans and joined Plans each count up to 5 a day.",
    "5 once per pub backed by your Pint Drop. A Been or nearby check-in on its own earns no points.",
    "5 for an accepted pint price. Add 5 for a price that updates an old or missing price, and 5 for a bill photo.",
    "A checked price can earn 10 more. Price points are capped at 50 a day, with one scoring update per pub every 24 hours.",
    "5 for each drink review logged to your account.",
    "50 for a London postcode district once every pub we list in it has a proven visit.",
    "1,000 for a London postcode letter area once you finish every district we list in it.",
    "20 for a pub you add and 5 for a fix, once a person accepts it.",
    "500 for each challenge finished with proven visits, and 500 more for the challenge of the month finished inside its month.",
  ],
  fence: "Points count your records, including logged drink reviews, never days running.",
  degraded: "Some of your records didn't load, so this total may be low. Try again later.",
} as const;
