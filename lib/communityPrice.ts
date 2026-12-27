import { observationOrder } from "@/lib/priceObservationDate";
// BROWSER-SAFE core of the community price-submission domain - "I'm in this pub
// and a pint is £4.20 tonight". Pure: no server imports, no node builtins, so
// the submit UI and the API route share ONE validator and can never drift
// (same split as lib/pintDropShared.ts under lib/pintDrops.ts).
//
// What a community price IS: a dated, sourced observation a drinker made
// tonight, attached to (venue, drink category), carrying `source: "community"`.
// What it is NOT: an edit of the dataset. It NEVER overwrites the scraped /
// sourced baseline - both stand, each with its own dated badge, per the
// app-wide rule that provenance is never flattened away (CONTEXT.md).
//
// This module is where a price is first SUBMITTED. The anonymous vouch lane
// that used to sit beside it, counting taps on an already-displayed figure, was
// retired by battle test L03: it was a third "Confirmed" vocabulary keyed on a
// hashed IP. Agreement is lib/pintTrust.ts's question now, read over authority
// keys derived from verified accounts.

import {
  CATEGORY_META,
  isDrinkCategory,
  isMapLensDrinkCategory,
  type DrinkCategory,
} from "@/lib/drinks";
import { cleanVenueId } from "@/lib/cleanVenueId";
import { DAY_MS } from "@/lib/dayMs";
import { DEFAULT_DRINK_MEASURE, type DrinkMeasure } from "@/lib/drinkMeasure";
import { currencyForVenueId, currencySymbol, formatMoney, type PriceCurrency } from "@/lib/formatGbp";
import { londonDayKey } from "@/lib/pintContributions";
import { priceBandBucket, type PriceBandArea } from "@/lib/priceBand";
import type { Venue } from "@/lib/venues";
import { venueHasRecordedPint, type ZonePintIndex } from "@/lib/zones";

/**
 * Plausible-price envelope for a UK drink, in GBP. Below the floor is a
 * fat-fingered entry (£4.50 typed as £0.45); above the ceiling is a typo or
 * noise, not an observation. Wider than the Pint Drop £1–£20 pint window
 * because this surface accepts every category - a round of cocktails or an
 * aged whisky can honestly clear £20.
 */
export const COMMUNITY_PRICE_MIN_GBP = 1;
export const COMMUNITY_PRICE_MAX_GBP = 30;

/**
 * The categories offered on the submit surface, in tap order. A deliberate
 * subset of DRINK_CATEGORIES: the drinks someone actually reads a price for off
 * a pub board. `other` is the honest catch-all so nothing is unrepresentable.
 * The server still accepts any DrinkCategory - this list is the UI's shortcut,
 * not a second allowlist.
 */
export const SUBMITTABLE_DRINK_CATEGORIES: readonly DrinkCategory[] = [
  "beer",
  "alcohol-free",
  "soft-drink",
  "coffee",
  "wine",
  "cocktail",
  "whisky",
  "other",
];

/** Categories that answer the no-alcohol map lens, in display priority. */
export const NO_ALCOHOL_DRINK_CATEGORIES: readonly DrinkCategory[] = [
  "alcohol-free",
  "soft-drink",
];

/** The default category the submit surface opens on - a pub is a pint first. */
export const DEFAULT_SUBMIT_CATEGORY: DrinkCategory = "beer";

/**
 * The MAP's candidate figure for a drink category: the newest corroborated
 * report, which is not necessarily the freshest one. The sheet shows
 * the freshest row; the map paints this one, so a lone fresh disagreement can
 * neither repaint the map nor un-paint an already-corroborated figure - only a
 * contradiction that itself reaches the threshold takes the map over. Derived
 * on the store's read path from the same per-(venue, category, actor) rows as
 * `corroborations`; never stored, never client-supplied.
 */
export type CommunityPriceMapCandidate = {
  priceGbp: number;
  /** Epoch ms of the candidate cluster's freshest agreeing report. */
  submittedAt: number;
  /** Independent submitters backing the candidate figure. */
  corroborations: number;
  /** Set when nothing here is corroborated and this is the newest report of an account. */
  accountVerified?: true;
  /** Set when this is the price the pub sent and a moderator approved. */
  fromPub?: true;
};

/** One community-submitted price observation, as stored and as returned. */
export type CommunityPrice = {
  /**
   * Opaque, stable id for this observation - the handle a reader needs to
   * REPORT the row and a moderator needs to HIDE it. Absent on an optimistic
   * client-side entry that the server has not answered for yet (nothing can be
   * reported until it exists server-side), and on any older payload. It carries
   * no submitter information: the actor token never leaves the store.
   */
  id?: string;
  venueId: string;
  drinkCategory: DrinkCategory;
  priceGbp: number;
  /** Epoch ms the observation was recorded (server clock, never the client's). */
  submittedAt: number;
  /** Always "community" - the provenance lane this price lives in. */
  source: "community";
  /** Set by the server only when this observation belongs to an account. */
  accountVerified?: true;
  /** Set by the server only for the price the pub sent and a moderator approved. */
  fromPub?: true;
  /** Set only on the client's optimistic entry until the server answers for it. */
  pending?: true;
  /** On a pending entry: the confirmed row it covers, which the map keeps reading. */
  confirmed?: CommunityPrice;
  /**
   * How many INDEPENDENT submitters agree with this figure, counting the one
   * who logged it - so a lone report is 1. Derived on the read path from the
   * per-(venue, category, actor) rows the store already holds; never stored,
   * never client-supplied. Absent means "unknown", read as 1 (the cautious
   * reading: an unknown-provenance figure has not earned the map).
   */
  corroborations?: number;
  /**
   * The category's newest corroborated figure, riding alongside the freshest
   * (sheet) row this object is. When none is corroborated it is the newest
   * account report, else the newest row. Absent when the category has no priced
   * row - the cautious reading falls back to the row itself.
   */
  mapCandidate?: CommunityPriceMapCandidate;
};

export type CommunityPriceAttribution =
  | { status: "credited"; handle: string }
  | { status: "anonymous" };

/** The normalised, trusted shape a validated submission becomes. */
export type CommunityPriceInput = {
  venueId: string;
  drinkCategory: DrinkCategory;
  priceGbp: number;
};

export type CommunityPriceValidation =
  | { ok: true; value: CommunityPriceInput }
  | { ok: false; error: string };

/** Human label for a category, reusing the one drinks vocabulary. */
export function submitCategoryLabel(category: DrinkCategory): string {
  return CATEGORY_META[category].label;
}

/** Parse a number from a JSON body or a form field; null when not a number. */
function readNumber(value: unknown, currency: PriceCurrency): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const text = value.trim().replace(",", ".");
    const cleaned = text.startsWith(currencySymbol(currency)) ? text.slice(1).trimStart() : text;
    if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(cleaned)) return null;
    const parsed = Number(cleaned);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/** Round GBP to whole pennies - the only precision a price has. */
export function roundToPennies(priceGbp: number): number {
  return Math.round(priceGbp * 100) / 100;
}

/** A new price this far from the last one for the drink at the pub is checked with the drinker first. */
const FAR_PRICE_RATIO = 0.4;

/**
 * The last price for the drink here, or null. The venue's recorded pint counts
 * only when it is not an estimate, and a half is never held against a pint.
 */
export function lastPriceHere(input: {
  latestGbp: number | undefined;
  recordedPintGbp: number | null;
  recordedIsEstimate: boolean;
  category: DrinkCategory;
  measure: DrinkMeasure;
}): number | null {
  if (input.measure !== DEFAULT_DRINK_MEASURE) return null;
  if (input.latestGbp !== undefined) return input.latestGbp;
  return input.category === "beer" && !input.recordedIsEstimate ? input.recordedPintGbp : null;
}

export function isFarFromLastPrice(priceGbp: number, lastPriceGbp: number | null | undefined): boolean {
  if (typeof lastPriceGbp !== "number" || !Number.isFinite(lastPriceGbp) || lastPriceGbp <= 0) return false;
  return Math.abs(priceGbp - lastPriceGbp) / lastPriceGbp > FAR_PRICE_RATIO;
}

/**
 * Trust boundary for a submitted price. Shared by the client (instant, friendly
 * feedback before any network hop) and the route (the authoritative check -
 * the client's verdict is never trusted). Error copy is reader-facing: it says
 * what a real price looks like rather than naming a constraint.
 */
export function validateCommunityPrice(input: unknown): CommunityPriceValidation {
  if (!input || typeof input !== "object") {
    return { ok: false, error: "Missing submission body." };
  }
  const raw = input as Record<string, unknown>;

  const venueId = cleanVenueId(raw.venueId);
  if (!venueId) return { ok: false, error: "Choose a venue." };

  const category = typeof raw.drinkCategory === "string" ? raw.drinkCategory.trim().toLowerCase() : "";
  if (!isDrinkCategory(category)) {
    return { ok: false, error: "Pick what you're drinking." };
  }

  const currency = currencyForVenueId(venueId);
  const parsed = readNumber(raw.priceGbp, currency);
  if (parsed === null) {
    if (typeof raw.priceGbp === "string" && /[€£]/.test(raw.priceGbp)) {
      return { ok: false, error: "Use this pub’s currency, like " + formatMoney(4.2, currency) + "." };
    }
    return { ok: false, error: "Type tonight's price, like 4.20." };
  }
  if (parsed < COMMUNITY_PRICE_MIN_GBP) {
    // A sub-unit entry is almost always a dropped digit (4.50 typed as 0.45),
    // so offer the ×10 reading back when it lands inside the envelope.
    const likely = roundToPennies(parsed * 10);
    const hint =
      likely >= COMMUNITY_PRICE_MIN_GBP && likely <= COMMUNITY_PRICE_MAX_GBP
        ? ` Did you mean ${formatMoney(likely, currency)}?`
        : "";
    return { ok: false, error: `Under ${formatMoney(COMMUNITY_PRICE_MIN_GBP, currency).replace(".00", "")} isn't a pub price.${hint}` };
  }
  if (parsed > COMMUNITY_PRICE_MAX_GBP) {
    return {
      ok: false,
      error: `${formatMoney(COMMUNITY_PRICE_MAX_GBP, currency).replace(".00", "")} is our ceiling for one drink. Double-check that one?`,
    };
  }

  return {
    ok: true,
    value: { venueId, drinkCategory: category, priceGbp: roundToPennies(parsed) },
  };
}

// ── Trust policy: what a community figure has to earn before it moves the map ─
//
// Captain decision 2026-07-26 (community-price-trust-model), closing review
// finding F1 (product half). ONE gate, pure read-side policy over rows the
// store already keeps - nothing new is written, and the pub's own sheet is
// never gated: a submission ALWAYS shows there from the first tap. What the
// gate protects is the MAP - pin colour, list rows and the cheapest buckets -
// where one account could otherwise repaint every pub in London (F1). A date
// only orders reports; it never retires one.
//
// The whole policy lives here, browser-safe, so the store that counts it, the
// merge that enforces it and the copy that explains it read the same constants.

/**
 * Independent submitters needed before a community price drives the map. Two
 * is the smallest number that is not "one stranger's word": it takes a second
 * independent contributor, in the same pub, agreeing about the same drink.
 */
export const COMMUNITY_PRICE_CORROBORATION_THRESHOLD = 2;

/**
 * Agreement window between two reports of the same drink at the same pub:
 * whichever is wider of 50p and 10% of the figure being corroborated.
 *
 * Both halves earn their place. The 50p FLOOR carries the pint case, where a
 * strict percentage is too mean: two honest drinkers at a £4.20 pub routinely
 * report £4.20 and £4.50 (board price vs till price, a different pump, a
 * rounding). 10% of £4.20 is 42p, which would reject that pair and leave the
 * feature never corroborating anything. The 10% FRACTION carries the top of the
 * envelope, where 50p is too mean instead: an £18 cocktail and an £18.90 one
 * are plainly the same drink, and the ceiling is £30. Taking the wider of the
 * two is deliberate - the failure mode we care about is a real corroboration
 * being refused, not two nearby-but-different drinks agreeing, because the
 * category is already pinned and both reports still have to be independent.
 */
const COMMUNITY_PRICE_AGREEMENT_FLOOR_GBP = 0.5;
const COMMUNITY_PRICE_AGREEMENT_FRACTION = 0.1;

/** Whole pennies - the only precision a price has, and the only one worth comparing in. */
function pennies(priceGbp: number): number {
  return Math.round(priceGbp * 100);
}

/**
 * Does `other` corroborate `reference`? Directional on purpose: the window is
 * sized off the figure being corroborated (the freshest report), not off some
 * symmetric midpoint, so the same reference always accepts the same band.
 * Compared in integer pennies - `4.7 - 4.2` is 0.5000000000000004 in binary
 * floating point, and a tolerance test that fails on that would be a bug.
 */
export function agreesWithinTolerance(referenceGbp: number, otherGbp: number): boolean {
  if (!Number.isFinite(referenceGbp) || !Number.isFinite(otherGbp)) return false;
  const window = Math.max(
    pennies(COMMUNITY_PRICE_AGREEMENT_FLOOR_GBP),
    Math.round(pennies(referenceGbp) * COMMUNITY_PRICE_AGREEMENT_FRACTION),
  );
  return Math.abs(pennies(referenceGbp) - pennies(otherGbp)) <= window;
}

/** Has this figure been corroborated by a second independent submitter? */
export function isCorroborated(price: Pick<CommunityPrice, "corroborations">): boolean {
  return (price.corroborations ?? 1) >= COMMUNITY_PRICE_CORROBORATION_THRESHOLD;
}

/**
 * The minimum a row needs before this module can ask whether two reports agree
 * and which cluster is best backed. Every price-shaped row the store, the map
 * and the trust ledger hold is one of these.
 */
export type CommunityPriceAgreementRow = {
  drinkCategory: DrinkCategory;
  priceGbp: number;
  submittedAt: number;
  actor: string | null;
};

/**
 * The bucket a row counts as ONE submitter under. An attributed row is its own
 * contributor. Legacy or imported rows without an actor all share a single
 * bucket: we cannot prove two of them came from different people, and the whole
 * point of the threshold is INDEPENDENCE, so the honest reading is "at most one
 * unattributed voice". Note this is stricter than the durable table's unique
 * constraint, which lets NULL-actor rows stack - deliberately: storage keeps
 * every observation, while the trust count refuses to assume they are
 * different drinkers.
 */
export function submitterBucket(actor: string | null): string {
  // The "anon:" sentinel cannot be produced by the "a:" branch, so a crafted
  // actor token can never impersonate the unattributed bucket or vice versa.
  return actor === null ? "anon:*" : `a:${actor}`;
}

/**
 * How many INDEPENDENT submitters back `reference`, counting whoever logged it.
 * Only rows for the same drink category that agree within the shared tolerance
 * count; a contributor who reported a different figure is not corroborating this
 * one, it is contradicting it. The pub is not an independent drinker, so its own
 * report backs no drinker's and no drinker's backs it.
 */
export function countCorroborations(
  rows: readonly CommunityPriceAgreementRow[],
  reference: CommunityPriceAgreementRow,
): number {
  const submitters = new Set<string>();
  for (const row of rows) {
    if (row.drinkCategory !== reference.drinkCategory || isPubActor(row.actor) !== isPubActor(reference.actor)) continue;
    if (!agreesWithinTolerance(reference.priceGbp, row.priceGbp)) continue;
    submitters.add(submitterBucket(row.actor));
  }
  return submitters.size;
}

/**
 * The newest row whose agreement cluster reaches the corroboration threshold,
 * else the newest row. A date only orders rows. Every row anchors its own
 * cluster (the set of rows agreeing with it within the shared tolerance),
 * which mirrors exactly how `corroborations` is counted for the sheet row -
 * one definition of agreement, every question asked of it here. This is what
 * stops a lone fresh disagreement un-painting an already-corroborated figure.
 * Null when the set has no priced row at all.
 *
 * ONE owner on purpose: the map candidate, the corroboration roll-up and the
 * credited trust cluster all read this, so a change to the selection rule can
 * never credit a cluster the map refuses to paint.
 */
export function bestCorroboratedRow<T extends CommunityPriceAgreementRow>(
  rows: readonly T[],
  now: number = Date.now(),
): { row: T; corroborations: number } | null {
  const counts = new Map<T, number>();
  const categories = new Map<string, T[]>();
  for (const row of rows) {
    if (!Number.isFinite(row.priceGbp)) continue;
    const key = `${row.drinkCategory}${isPubActor(row.actor) ? ":pub" : ""}`;
    const category = categories.get(key) ?? [];
    category.push(row);
    categories.set(key, category);
  }
  for (const category of categories.values()) {
    category.sort((a, b) => pennies(a.priceGbp) - pennies(b.priceGbp));
    const actors = new Map<string, number>();
    let left = 0;
    let right = 0;
    for (const row of category) {
      const price = pennies(row.priceGbp);
      const window = Math.max(pennies(COMMUNITY_PRICE_AGREEMENT_FLOOR_GBP), Math.round(price * COMMUNITY_PRICE_AGREEMENT_FRACTION));
      for (let next = category[right]; next && pennies(next.priceGbp) <= price + window; next = category[++right]) {
        const actor = submitterBucket(next.actor);
        actors.set(actor, (actors.get(actor) ?? 0) + 1);
      }
      for (let gone = category[left]; gone && left < right && pennies(gone.priceGbp) < price - window; gone = category[++left]) {
        const actor = submitterBucket(gone.actor);
        const count = actors.get(actor)! - 1;
        if (count === 0) actors.delete(actor);
        else actors.set(actor, count);
      }
      counts.set(row, actors.size);
    }
  }
  let best: T | null = null;
  let bestCount = 0;
  for (const row of rows) {
    if (!counts.has(row)) continue;
    const count = counts.get(row) ?? 0;
    if (
      !best ||
      (count >= COMMUNITY_PRICE_CORROBORATION_THRESHOLD && bestCount < COMMUNITY_PRICE_CORROBORATION_THRESHOLD) ||
      ((count >= COMMUNITY_PRICE_CORROBORATION_THRESHOLD) === (bestCount >= COMMUNITY_PRICE_CORROBORATION_THRESHOLD) && observationOrder(row.submittedAt, now) >= observationOrder(best.submittedAt, now))
    ) {
      best = row;
      bestCount = count;
    }
  }
  return best ? { row: best, corroborations: bestCount } : null;
}

const PUB_ACTOR_PREFIX = "pub:";

/** The submitter of a pub's own approved price. Only lib/savePubPint.server.ts writes one. */
export function pubActor(venueId: string): string {
  return `${PUB_ACTOR_PREFIX}${venueId}`;
}

export function isPubActor(actor: string | null): boolean {
  return actor?.startsWith(PUB_ACTOR_PREFIX) ?? false;
}

/**
 * A corroborated community price drives the map, whatever its age. So does the
 * price a pub sent, because a moderator approved it (ADR 0010).
 * `mapPintOf` also admits an account report for a venue with no recorded price.
 */
export function drivesMap(
  price: Pick<CommunityPrice, "corroborations" | "submittedAt" | "fromPub">,
): boolean {
  return price.fromPub === true || isCorroborated(price);
}

/** The two marks a price can carry, copied from a row or an API payload that may hold neither. */
export function priceMarks(price: { accountVerified?: unknown; fromPub?: unknown }): Pick<CommunityPrice, "accountVerified" | "fromPub"> {
  return {
    ...(price.accountVerified === true ? { accountVerified: true } : {}),
    ...(price.fromPub === true ? { fromPub: true } : {}),
  };
}

/**
 * What the map would actually paint for this category: the newest
 * corroborated figure when the store attached one, else the row itself (the
 * cautious fallback). Resolving here, in the one vocabulary, is
 * what stops a lone fresh disagreement un-painting a corroborated price: the
 * sheet row and the map figure are allowed to differ, and every map-side
 * consumer must ask for the candidate rather than trusting the sheet row.
 */
export function mapCandidateOf(price: CommunityPrice): CommunityPrice {
  const candidate = price.mapCandidate;
  if (!candidate) return price;
  return {
    venueId: price.venueId,
    drinkCategory: price.drinkCategory,
    priceGbp: candidate.priceGbp,
    submittedAt: candidate.submittedAt,
    source: "community",
    corroborations: candidate.corroborations,
    ...priceMarks(candidate),
  };
}

export function acceptedMapPrice(
  row: CommunityPrice, venueId: string, now = Date.now(),
): CommunityPrice | null {
  const price = row.pending ? row.confirmed : row;
  if (!price || price.pending || price.venueId !== venueId || price.drinkCategory !== row.drinkCategory
    || price.source !== "community") return null;
  const candidate = mapCandidateOf(price);
  if (candidate.submittedAt > now
    || !Number.isFinite(candidate.priceGbp) || candidate.priceGbp < COMMUNITY_PRICE_MIN_GBP
    || candidate.priceGbp > COMMUNITY_PRICE_MAX_GBP) return null;
  return drivesMap(candidate) ? candidate : null;
}

export type RecordedPriceFields = Pick<
  Venue,
  "id" | "cheapestPrice" | "priceSource" | "priceObservedAt" | "hasRecordedPrice" | "fairPint"
>;

/**
 * True when the venue is known to have no recorded, listed or contributed
 * price, only an estimate. An unknown bundle read answers false.
 */
export function canReplaceEstimate(
  venue: RecordedPriceFields,
  contributorPrice: number | null | undefined,
  zoneIndex?: Pick<ZonePintIndex, "recordedPintVenueIds"> | null,
): boolean {
  return venue.cheapestPrice === null && venueHasRecordedPint(venue, zoneIndex) === false &&
    !venue.priceSource && !venue.priceObservedAt && !venue.fairPint && contributorPrice == null;
}

/** A pint report that the server tied to a signed-in account. */
function isAccountPint(
  price: Pick<CommunityPrice, "drinkCategory" | "accountVerified" | "submittedAt">,
): boolean {
  return price.drinkCategory === "beer" && price.accountVerified === true;
}

/** The newest pint report of an account that this row carries: the row itself, or the candidate that rides with it. */
function accountPintOf(price: CommunityPrice): CommunityPrice | null {
  if (isAccountPint(price)) return price;
  const candidate = mapCandidateOf(price);
  return isAccountPint(candidate) ? candidate : null;
}

/**
 * The pint figure the map paints from a venue's freshest beer row, or null.
 * A corroborated candidate always wins. Otherwise the freshest account report
 * paints, but only where the venue has nothing but an estimate. A newer report
 * that no account made does not take its place (ADR 0010).
 */
export function mapPintOf(
  price: CommunityPrice,
  replacesEstimate: () => boolean,
  now = Date.now(),
): CommunityPrice | null {
  if (price.drinkCategory !== "beer" || price.source !== "community") return null;
  const candidate = acceptedMapPrice(price, price.venueId, now);
  if (candidate) return candidate;
  const report = accountPintOf(price);
  return !price.pending && report && Number.isFinite(observationOrder(report.submittedAt, now))
    && report.priceGbp >= COMMUNITY_PRICE_MIN_GBP && report.priceGbp <= COMMUNITY_PRICE_MAX_GBP
    && replacesEstimate() ? report : null;
}

/**
 * The gate applied to the figure the MAP would paint for this category - the
 * newest corroborated candidate when the store attached one, else the
 * row itself (the same cautious fallback `mapCandidateOf` takes). Takes only the
 * three fields the gate reads, so a sheet row and a full record can both ask it.
 */
function mapCandidateDrivesMap(
  price: Pick<CommunityPrice, "corroborations" | "submittedAt" | "mapCandidate" | "fromPub">,
): boolean {
  return drivesMap(price.mapCandidate ?? price);
}

/** The freshest observation in a venue's per-category list, any drink. */
export function freshestCommunityPrice(
  rows: readonly CommunityPrice[] | undefined,
): CommunityPrice | null {
  if (!rows) return null;
  return rows.reduce<CommunityPrice | null>(
    (best, row) => (best === null || row.submittedAt > best.submittedAt ? row : best),
    null,
  );
}

/**
 * The freshest BEER observation in a venue's per-category list.
 * Pin colours (priceBucket) and the hover price line are pint-oriented, so a
 * £18 cocktail must never recolour a pin or read as the pub's pint price.
 */
export function freshestPintPrice(
  rows: readonly CommunityPrice[] | undefined,
): CommunityPrice | null {
  return freshestCommunityPrice(rows?.filter((row) => row.drinkCategory === "beer"));
}

/** The beer row the map reads: a pending entry stands aside for the confirmed row it covers. */
export function confirmedPintPrice(
  rows: readonly CommunityPrice[] | undefined,
): CommunityPrice | null {
  const pint = freshestPintPrice(rows);
  return pint?.pending ? (pint.confirmed ?? null) : pint;
}

/**
 * The freshest pint per venue, as one map - what the map's pins carry.
 *
 * Hands back `previous` itself when the answer has not changed. Every first
 * open of a pub writes that pub's (often empty) price list, which made a new
 * map here, which made the canvas rebuild every pin and re-send the whole
 * source about a second after the tap - a long task waiting for the next one.
 * Identity is the signal the canvas keys on, so an equal answer keeps it.
 */
export function freshestPintByVenue(
  byVenueId: ReadonlyMap<string, readonly CommunityPrice[]>,
  previous?: Map<string, CommunityPrice> | null,
): Map<string, CommunityPrice> {
  const freshest = new Map<string, CommunityPrice>();
  for (const [venueId, rows] of byVenueId) {
    const top = confirmedPintPrice(rows);
    if (top) freshest.set(venueId, top);
  }
  if (previous && previous.size === freshest.size) {
    let same = true;
    for (const [venueId, top] of freshest) {
      if (previous.get(venueId) !== top) {
        same = false;
        break;
      }
    }
    if (same) return previous;
  }
  return freshest;
}

/**
 * The pin/pin-band bucket a pint price falls into: 0 = cheap, 1 = average,
 * 2 = expensive, 3 = unknown (no price). The thresholds are lib/priceBand.ts's
 * city terciles (London: cheap up to £5.20, average up to £6.15), no longer a
 * typed £5.50 and £7. Kept under this name here because the OG city-map card's
 * server-only band counter (lib/ogCityPriceBands.server.ts) and the pin share
 * it; lib/mapGeoJson.ts re-exports it for the pin drawing code
 * and its existing tests.
 */
export function priceBucket(price: number | null, area?: PriceBandArea): number {
  return priceBandBucket(price, area);
}

/**
 * Does this report earn the pin a PROVISIONAL mark - the small badge that says
 * "someone reported here" without saying what the price is?
 *
 * Captain decision 2026-07-26: visibility is ungated, authority is not. A first
 * report shows on the map immediately, in a state that is visibly not a price,
 * so the drinker who logged it sees their own mark; the pin's COLOUR, the list
 * row and the cheapest buckets still move only on `drivesMap`. This predicate is
 * deliberately NOT consulted by `mergeCommunityPriceSignals` - it rides beside
 * that merge, never through it.
 *
 * The conditions, in the order they can disqualify a report:
 *   - beer only. Pins are pint-priced surfaces, so a wine or cocktail report
 *     cannot be "one away" from moving a pin and must not imply it can;
 *   - the category's map candidate is NOT already driving the map. A pub whose
 *     confirmed £4.20 is on the pin is not provisional just because someone has
 *     since logged a lone disagreeing figure - the map is stamped, and the
 *     sheet is where that disagreement is read;
 *   - the report is not an account pint at a venue that takes one, because
 *     `mapPintOf` paints that report as the pin's price;
 *   - the server has answered for it. Until then its account and count are
 *     unknown, so it can neither paint nor mark.
 */
export function marksMapProvisionally(
  price: Pick<
    CommunityPrice,
    "drinkCategory" | "corroborations" | "submittedAt" | "mapCandidate" | "accountVerified" | "pending" | "fromPub"
  >,
  replacesEstimate: () => boolean = () => false,
): boolean {
  if (price.drinkCategory !== "beer" || price.pending) return false;
  if (mapCandidateDrivesMap(price)) return false;
  return !((price.accountVerified || price.mapCandidate?.accountVerified) && replacesEstimate());
}

/**
 * Is THIS figure the one painting the map right now? Stricter than `drivesMap`
 * on purpose - it is the receipt's question, and the receipt must never claim
 * map presence the figure does not have:
 *
 *   - only beer can restamp (pins and list rows are pint-priced surfaces);
 *   - the figure must BE the category's map candidate, not merely corroborated
 *     (a corroborated £4.20 stays on the map while your £9.00 waits);
 *   - the candidate must pass both map gates, or be the freshest account
 *     report on a venue with only an estimate (`mapPintOf`); and
 *   - a Pint Drop we know is newer outranks it in the merge, so it outranks
 *     the claim here too. An unknown drop age reads as "no newer drop", the
 *     same reading mergeCommunityPriceSignals takes.
 */
export function paintsMap(
  price: CommunityPrice,
  pintDropAt?: number | null,
  replacesEstimate = false,
): boolean {
  const painted = mapPintOf(price, () => replacesEstimate);
  if (!painted || pennies(painted.priceGbp) !== pennies(price.priceGbp)) return false;
  if (typeof pintDropAt === "number" && pintDropAt > observationOrder(painted.submittedAt)) return false;
  return true;
}

/**
 * How far a community price can reach on the pin behind the surface asking.
 * TWO claims live in here and they are not the same claim, which is why this is
 * an enum rather than the boolean it replaced: a pin that can wear the
 * provisional mark is not necessarily a pin that can ever print a price.
 *
 *   paint - a curated pin. It carries the mark now and, once the figure is
 *           corroborated, the price itself;
 *   mark  - a UK base pin. It carries the mark now. The price follows once
 *           the report is the pub's price (lib/loggedPints.ts), because
 *           `mergeCommunityPriceSignals` never reaches a `venue-uk-*` id;
 *   page  - a surface with no pin at all.
 */
export type CommunityPriceMapReach = "paint" | "mark" | "page";

/**
 * The pre-submit promise about a category's REACH, kept per category and per
 * surface so the note can never promise more than the pin behind it can pay.
 * A map-lens drink on a curated pin adds no sentence; a base pin, a pinless
 * surface and submit-only non-lens categories (today: `other`) say the price
 * stays on the pub's page.
 */
export function communityReachNote(
  category: DrinkCategory,
  reach: CommunityPriceMapReach = "paint",
): string {
  if (category === "beer") {
    if (reach === "paint") return "";
    if (reach === "mark") {
      return "It marks this pub's pin straight away.";
    }
    return "It stays on this pub's page.";
  }
  if (isMapLensDrinkCategory(category)) {
    return reach === "paint" ? "" : "It stays on this pub's page.";
  }
  return "The map prices pints, so it stays on this pub's page.";
}

/**
 * The provisional mark in one short line, for the map hover card.
 */
export const COMMUNITY_PROVISIONAL_SHORT_NOTE =
  "A Pint Drop at this pub.";

/**
 * The dated half of the restamp: "today" / "yesterday" / "3 Jul". Deliberately
 * a DAY label, not a relative clock - a price is an observation of a night, and
 * "today" is the word that makes the map change feel like tonight's map.
 * Compared on London calendar days so a 00:30 submission still reads as the
 * day the drinker was in the pub.
 */
export function formatPriceDay(submittedAt: number, now: number = Date.now()): string {
  if (!Number.isFinite(submittedAt)) return "";
  const submittedDay = londonDayKey(new Date(submittedAt));
  const today = londonDayKey(new Date(now));
  if (submittedDay === today) return "today";
  // Step back one calendar day at UTC midnight: a London day is 23 or 25 hours
  // long across a clock change, so now - DAY_MS can land two days back or none.
  const yesterday = new Date(Date.parse(`${today}T00:00:00Z`) - DAY_MS).toISOString().slice(0, 10);
  if (submittedDay === yesterday) return "yesterday";
  return new Date(submittedAt).toLocaleDateString("en-GB", {
    timeZone: "Europe/London",
    day: "numeric",
    month: "short",
  });
}

