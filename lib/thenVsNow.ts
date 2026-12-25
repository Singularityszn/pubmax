import { isFiniteNumber } from "@/lib/finiteNumber";
import { isRecentReport } from "@/lib/priceAskWindow";
import type { Provenance } from "@/lib/curation";
import type { OptimisticSpillState } from "@/lib/feed";
import { heldPriceWord, venueBundlePrices, venueSourcedPrice } from "@/lib/venuePriceLane";
import type { ListedPriceInput } from "@/lib/priceTier";
import { trustPillLabel } from "@/lib/trustPill";
import { heldPriceEvidence } from "@/lib/heldPriceEvidence";
import { formatFreshness, hasPintPriceSemantics, type Venue } from "@/lib/venues";
import { selectedVenuePintEvidence } from "@/lib/comparableVenuePint";
import { namedLegacyPintPriceSource } from "@/lib/legacyPriceEvidence.mjs";
import { drinkMeasureName, measureFromServingSize, measureNamedInDrinkText, statedDrinkMeasure, type DrinkMeasure } from "@/lib/drinkMeasure";
import { comparisonBeerName } from "@/lib/namedComparisonDrinkKey";
import { drinkAgreementKey } from "@/lib/pintDropAgreement";
import { isComparablePintServing, pintObservationTime } from "@/lib/comparablePint.mjs";
import { firstHttp } from "@/lib/httpUrl";
import type { MapLensPrice } from "@/lib/mapExperienceLens";

// "Then vs Now" — connect a venue's baseline dataset price ("then") to the most
// recent community-reported Pint Drop price ("now"). Pure/testable: no fetch, no
// React, no side effects. The /discover page feeds it grouped Venue[] plus the
// public drops from GET /api/pint-drops and renders the result.

// The minimal community-drop shape computeThenVsNow reads. The public
// /api/pint-drops DTO satisfies this (it carries venueId, priceGbp, createdAt);
// callers narrow the API payload to this before passing it in.
export type ThenVsNowDrop = {
  venueId: string;
  priceGbp: number | null;
  createdAt: string;
};

// The "then" half: the three fields this reads off a venue and nothing else. A
// grouped `Venue` satisfies it, and so does a baseline row cut at build time
// (lib/discoverBoard.ts), so asking for a comparison never means downloading
// the whole priced dataset to a browser.
export type ThenVsNowVenue = {
  id: string;
  name: string;
  cheapestPrice: number | null;
};

// One resolved comparison row, ready to hand straight to a card.
// - thenGbp  = the venue's baseline/dataset cheapest price
// - nowGbp   = the price on the most-recent priced community drop for that venue
// - deltaGbp = nowGbp - thenGbp (positive → gone up, negative → gone down)
// - pct      = deltaGbp / thenGbp * 100 (0 when thenGbp is 0, guarded)
export type ThenVsNowItem = {
  venueId: string;
  venueName: string;
  thenGbp: number;
  nowGbp: number;
  deltaGbp: number;
  pct: number;
};

// The most-recent priced drop for a venue: filter to drops carrying a usable
// price, then pick the newest by createdAt (ISO strings sort lexicographically).
// Returns null when the venue has no priced community drop at all.
function mostRecentPricedDrop(drops: ThenVsNowDrop[]): ThenVsNowDrop | null {
  let best: ThenVsNowDrop | null = null;
  for (const drop of drops) {
    if (!isFiniteNumber(drop.priceGbp)) continue;
    if (!best || drop.createdAt.localeCompare(best.createdAt) > 0) best = drop;
  }
  return best;
}

// Build the "Then vs Now" rows. A venue only qualifies when it carries BOTH
// signals: a baseline `cheapestPrice` ("then") AND at least one priced community
// drop ("now"). Venues missing either are silently ignored.
//
// Ranking: biggest movers first — by absolute delta descending (the drops that
// tell the most striking price story lead), ties broken on venue name so the
// order is deterministic across renders. `limit` caps the returned list.
export function computeThenVsNow(
  venues: readonly ThenVsNowVenue[],
  drops: ThenVsNowDrop[],
  limit = 8,
): ThenVsNowItem[] {
  // Bucket drops by venue once so each venue is a single Map read.
  const byVenue = new Map<string, ThenVsNowDrop[]>();
  for (const drop of drops) {
    const key = drop.venueId;
    if (!key) continue;
    byVenue.set(key, [...(byVenue.get(key) ?? []), drop]);
  }

  const items: ThenVsNowItem[] = [];
  for (const venue of venues) {
    const thenGbp = venue.cheapestPrice;
    if (!isFiniteNumber(thenGbp)) continue; // no "then" baseline → skip

    const now = mostRecentPricedDrop(byVenue.get(venue.id) ?? []);
    if (!now || !isFiniteNumber(now.priceGbp)) continue; // no "now" community price → skip

    const nowGbp = now.priceGbp;
    const deltaGbp = nowGbp - thenGbp;
    const pct = thenGbp !== 0 ? (deltaGbp / thenGbp) * 100 : 0;

    items.push({
      venueId: venue.id,
      venueName: venue.name,
      thenGbp,
      nowGbp,
      deltaGbp,
      pct,
    });
  }

  return items
    .sort(
      (a, b) =>
        Math.abs(b.deltaGbp) - Math.abs(a.deltaGbp) ||
        a.venueName.localeCompare(b.venueName),
    )
    .slice(0, Math.max(0, limit));
}

// The Prices tab's price history resolves selected price evidence for the venue sheet.

// One resolved figure in a venue's price story. `provenance` is carried through
// verbatim so the surface can badge each row (sourced / contributor / anecdote
// / demo) and never flatten a demo price into "real" community data.
export type VenuePriceStamp = {
  gbp: number;
  provenance: Provenance;
  isFresh?: boolean;
  // The label describes the record's status. Its dates stay in evidence,
  // because a log date does not necessarily date the price.
  label: string;
  evidence: {
    drink: string | null;
    serving: string | null;
    publisher: string | null;
    sourceUrl: string | null;
    recordedAt: string | null;
    dateKind: "read" | "logged";
    /** A memory can have a known log date without a known price date. */
    priceDateKnown?: boolean;
  };
};

export type VenuePriceStory = {
  venueId: string;
  venueName: string;
  // The selected record, omitted when now already displays that same report.
  baseline: VenuePriceStamp | null;
  // The newest priced community drop, when present. Its label says whether it
  // is still fresh enough to describe as tonight's price.
  now: VenuePriceStamp | null;
  // comparableStoryPrices owns whether these differences can be claimed.
  deltaGbp: number | null;
  pct: number | null;
  // True when there is nothing to show at all — the surface renders its honest
  // empty state ("no price story on record yet").
  isEmpty: boolean;
};

// The public fields needed by the venue story. VenueInspector already holds
// full Pint Drops, including their public-safe attribution.
export type VenuePriceStoryDrop = ThenVsNowDrop & {
  optimistic?: OptimisticSpillState;
  drink?: string | null;
  measure?: DrinkMeasure | null;
  measureLabel?: string | null;
  era?: string | null;
  handle?: string | null;
  provenance: Provenance;
};

export function reportedServing(drop: Pick<VenuePriceStoryDrop, "drink" | "measure" | "measureLabel">): string | null {
  const measure = drop.measure === undefined
    ? measureNamedInDrinkText(drop.drink ?? "") ?? "pint"
    : statedDrinkMeasure(drop.measure);
  if (!measure) return null;
  if (measure === "other") return drop.measureLabel?.trim() || null;
  return drinkMeasureName(measure).toLowerCase();
}

const drinkKey = (stamp: VenuePriceStamp) => drinkAgreementKey({ drink: stamp.evidence.drink ?? "", priceGbp: stamp.gbp });
const servingKey = (stamp: VenuePriceStamp) => measureFromServingSize(stamp.evidence.serving)
  ?? (stamp.evidence.serving?.trim().toLowerCase().replace(/\s+/g, " ") || null);

function comparableStoryPrices(baseline: VenuePriceStamp, report: VenuePriceStamp, now: number): boolean {
  const baselineAt = pintObservationTime(baseline.evidence.recordedAt, now);
  const reportAt = pintObservationTime(report.evidence.recordedAt, now);
  return report.isFresh === true && baseline.gbp > 0 && report.gbp > 0
    && baseline.evidence.priceDateKnown !== false && report.evidence.priceDateKnown !== false
    && baseline.provenance !== "demo" && baseline.provenance !== "anecdote"
    && drinkKey(baseline) !== null && drinkKey(baseline) === drinkKey(report)
    && servingKey(baseline) !== null && servingKey(baseline) === servingKey(report)
    && Boolean(baseline.evidence.publisher && report.evidence.publisher)
    && baselineAt !== null && reportAt !== null && baselineAt < reportAt;
}

export function isDatedPriceLog(drop: Pick<VenuePriceStoryDrop, "era" | "provenance">): boolean {
  const era = drop.era?.trim().toLowerCase();
  return (!era || era === "tonight") && drop.provenance === "contributor";
}

function communityPriceStamp(drop: VenuePriceStoryDrop, now: number): VenuePriceStamp | null {
  if (!isFiniteNumber(drop.priceGbp)) return null;
  const submittedAt = pintObservationTime(drop.createdAt, now);
  // Only the current log's empty era or explicit Tonight preset dates the
  // price. Other eras can describe a memory beside an unrelated price.
  const priceDateKnown = isDatedPriceLog(drop);
  const isFresh = priceDateKnown && submittedAt !== null && isRecentReport({ submittedAt }, now);
  const freshness = submittedAt === null ? "Log date unknown" : formatFreshness(drop.createdAt, new Date(now));
  return {
    gbp: drop.priceGbp,
    provenance: drop.provenance,
    isFresh,
    label: !priceDateKnown
      ? "Reported price"
      : submittedAt === null
      ? "Community report · log date unknown"
      : isFresh ? "Community tonight" : freshness,
    evidence: {
      drink: drop.drink?.trim() || null,
      serving: reportedServing(drop),
      publisher: drop.handle?.trim() ? `Reported by ${drop.handle.trim()}` : null,
      sourceUrl: null,
      recordedAt: submittedAt === null ? null : new Date(submittedAt).toISOString(),
      dateKind: "logged",
      ...(!priceDateKnown ? { priceDateKnown: false } : {}),
    },
  };
}

/** A date belonging to this price record, not a later collection stamp. */
function priceRecordDate(value: unknown, now: number): string | null {
  const at = pintObservationTime(value, now);
  return at === null ? null : new Date(at).toISOString();
}

type SelectedPriceRecord = { stamp: VenuePriceStamp; report: VenuePriceStoryDrop | null };

function listedPriceRecord(listed: ListedPriceInput, now: number): SelectedPriceRecord {
  return {
    report: null,
    stamp: {
      gbp: listed.priceGbp,
      provenance: "sourced",
      label: trustPillLabel("listed"),
      evidence: {
        drink: listed.drinkLabel?.trim() || null,
        serving: listed.servingSize?.trim() || null,
        publisher: listed.publisher?.trim() || null,
        sourceUrl: firstHttp(listed.sourceUrl) || null,
        recordedAt: priceRecordDate(listed.observedAt, now),
        dateKind: "read",
      },
    },
  };
}

// The same precedence as the headline (venuePriceLane): a listed bundle row
// outranks the dataset baseline.
function selectedPriceRecord(venue: Venue, drops: VenuePriceStoryDrop[], now: number): SelectedPriceRecord | null {
  const gbp = venue.cheapestPrice;
  const listed = venueBundlePrices(venue).listed;
  if (!isFiniteNumber(gbp)) return listed ? listedPriceRecord(listed, now) : null;

  // A refresh owns the amount even when a dataset row has the same number.
  // The refresh contract records no drink or serving.
  const update = venueSourcedPrice(venue);
  if (update) {
    const sourceUrl = firstHttp(update.sourceUrl) || null;
    return {
      report: null,
      stamp: {
          gbp,
          provenance: update.provenance,
          label: "Listed update on record",
          evidence: {
            drink: null,
            serving: null,
            publisher: update.sourceLabel.trim() || null,
            sourceUrl,
            recordedAt: priceRecordDate(update.observedAt, now),
            dateKind: "read",
          },
        },
      };
    }

    if (venue.latestContributorPrice === gbp && venue.latestContributorAt) {
      const selectedAt = Date.parse(venue.latestContributorAt);
      const matching = drops.filter((drop) => drop.venueId === venue.id
        && drop.provenance === "contributor" && drop.priceGbp === gbp
        && Date.parse(drop.createdAt) === selectedAt && drop.drink === venue.cheapestPint);
      // Multiple matching reports cannot identify whose attribution was selected.
      const selectedStamp = matching.length === 1 ? communityPriceStamp(matching[0]!, now) : null;
      return {
        report: matching.length === 1 ? matching[0]! : null,
        stamp: {
          ...(selectedStamp ?? {
            gbp,
            provenance: "contributor",
            evidence: {
              drink: venue.cheapestPint.trim() || null,
              serving: null,
              publisher: null,
              sourceUrl: null,
              recordedAt: priceRecordDate(venue.latestContributorAt, now),
              dateKind: "logged",
              priceDateKnown: false,
            },
          }),
          label: "Community price on record",
        },
      };
    }

    if (listed) return listedPriceRecord(listed, now);

    const selected = selectedVenuePintEvidence(venue, now);
    const row = venue.prices?.find((price) => price.price_gbp === gbp);
    const source = row ? namedLegacyPintPriceSource(row) : null;
    const namedMeasure = measureNamedInDrinkText(selected.cheapestPint ?? "");
    const legacyServing = row && hasPintPriceSemantics(venue)
      ? namedMeasure ? drinkMeasureName(namedMeasure).toLowerCase()
        : isComparablePintServing({ cheapestPint: selected.cheapestPint }) ? "pint" : null
      : null;
    return {
      report: null,
      stamp: {
      gbp,
      provenance: venue.curation.provenance ?? "sourced",
      label: heldPriceWord(heldPriceEvidence(venue, gbp)),
      evidence: {
        drink: selected.cheapestPint?.trim() || null,
        serving: selected.measure?.trim() || legacyServing,
        publisher: selected.priceSource === "app-dataset" ? null : selected.priceSource?.trim() || null,
        sourceUrl: source?.url ?? null,
        recordedAt: priceRecordDate(selected.priceObservedAt, now),
        dateKind: "read",
      },
    },
  };
}

/** Resolve each displayed amount from its own selected record. */
export function computeVenuePriceStory(
  venue: Venue,
  drops: VenuePriceStoryDrop[],
  now: number = Date.now(),
): VenuePriceStory {
  const savedDrops = drops.filter((drop) => !drop.optimistic);
  const selected = selectedPriceRecord(venue, savedDrops, now);
  const nowDrop = mostRecentPricedDrop(savedDrops.filter((drop) => drop.venueId === venue.id)) as VenuePriceStoryDrop | null;
  const nowStamp = nowDrop ? communityPriceStamp(nowDrop, now) : null;
  const sameReport = nowDrop !== null && selected?.report === nowDrop;
  const baseline = sameReport ? null : selected?.stamp ?? null;
  const comparable = baseline && nowStamp && comparableStoryPrices(baseline, nowStamp, now);
  const deltaGbp = comparable ? nowStamp.gbp - baseline.gbp : null;
  const pct = comparable ? ((nowStamp.gbp - baseline.gbp) / baseline.gbp) * 100 : null;

  return {
    venueId: venue.id,
    venueName: venue.name,
    baseline,
    now: nowStamp,
    deltaGbp,
    pct,
    isEmpty: !baseline && !nowStamp,
  };
}

function lensPriceStamp(price: MapLensPrice, now: number): VenuePriceStamp {
  const community = price.source === "community";
  const at = community && isFiniteNumber(price.submittedAt) ? new Date(price.submittedAt).toISOString() : price.observedAt;
  return {
    gbp: price.priceGbp,
    provenance: community ? "contributor" : "sourced",
    label: community ? "Community price on record" : trustPillLabel("listed"),
    evidence: {
      drink: price.drinkLabel?.trim() || price.categoryLabel,
      serving: price.servingSize?.trim() || null,
      publisher: null,
      sourceUrl: firstHttp(price.sourceUrl) || null,
      recordedAt: priceRecordDate(at, now),
      dateKind: community ? "logged" : "read",
    },
  };
}

/**
 * The story for a selected drink: the figure the sheet heads with, and the
 * newest Pint Drop that names that same drink in the same serving. A category
 * alone never selects a price, and a pint never stands in for the drink.
 */
export function computeDrinkLensPriceStory(
  venue: Pick<Venue, "id" | "name">,
  drops: VenuePriceStoryDrop[],
  price: MapLensPrice | null,
  now: number = Date.now(),
  namedPint?: string | null,
): VenuePriceStory {
  const baseline = price ? lensPriceStamp(price, now) : null;
  // Without a listed price, only a request for a specific pint gives both name and serving.
  const name = baseline ? drinkKey(baseline) : drinkAgreementKey({ drink: namedPint ?? "", priceGbp: null });
  const serving = baseline ? servingKey(baseline) : "pint";
  const label = (key: string | null) => namedPint && serving === "pint" && key ? comparisonBeerName(key).toLowerCase() : key;
  const requested = label(name);
  const sameDrink = requested !== null ? drops.filter((drop) => {
    if (drop.optimistic || drop.venueId !== venue.id) return false;
    const stamp = communityPriceStamp(drop, now);
    return stamp !== null && servingKey(stamp) === serving && label(drinkKey(stamp)) === requested;
  }) : [];
  const nowDrop = mostRecentPricedDrop(sameDrink) as VenuePriceStoryDrop | null;
  const nowStamp = nowDrop ? communityPriceStamp(nowDrop, now) : null;
  const comparable = baseline && nowStamp && comparableStoryPrices(baseline, nowStamp, now);
  return {
    venueId: venue.id,
    venueName: venue.name,
    baseline,
    now: nowStamp,
    deltaGbp: comparable ? nowStamp.gbp - baseline.gbp : null,
    pct: comparable ? ((nowStamp.gbp - baseline.gbp) / baseline.gbp) * 100 : null,
    isEmpty: !baseline && !nowStamp,
  };
}
