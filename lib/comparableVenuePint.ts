import { hasPintPriceCap } from "@/lib/pintPriceCapValue";
import { comparablePint } from "@/lib/comparablePint.mjs";
import { legacyCheapestPriceEvidence, type LegacyPriceEvidenceRow } from "@/lib/legacyPriceEvidence.mjs";
import { priceRowReadDay } from "@/lib/priceReadDay.mjs";
import { isPubVenueKind } from "@/lib/venueKindFilters";
import type { Venue } from "@/lib/venues";
import type { MapLensPrice } from "@/lib/mapExperienceLens";

export type ComparablePintSignal = { latestContributorPrice: number | null; latestContributorAt?: number | null };
export type PintCapSignals = ReadonlyMap<string, ComparablePintSignal>;

export type ComparablePintVenue = Pick<Venue, "cheapestPrice"> & Partial<Pick<Venue,
  "kind" | "legacyOsmBar" | "bundlePint" | "priceSource" | "priceObservedAt" |
  "anchorLabel" | "latestContributorPrice" | "latestContributorAt"
  | "cheapestPint" | "measure"
>> & { prices?: readonly LegacyPriceEvidenceRow[]; sourcedPrice?: { sourceLabel: string; observedAt: string } | null };

/** False when the pin's own listing names the pint, whatever older rows its record holds. */
export function pintReadFromRows(venue: Pick<ComparablePintVenue, "bundlePint" | "prices">): boolean {
  return !venue.bundlePint && Boolean(venue.prices?.some(({ price_gbp }) => price_gbp != null));
}

export function selectedVenuePintEvidence(venue: ComparablePintVenue, now?: number) {
  return pintReadFromRows(venue)
    ? legacyCheapestPriceEvidence(venue.prices ?? [], venue.cheapestPrice, now)
    : {
        priceSource: venue.priceSource,
        priceObservedAt: venue.priceObservedAt,
        cheapestPint: venue.cheapestPint,
        measure: venue.measure,
      };
}

/**
 * The listed pub's own evidence for its figure. Its price record may name the
 * drink only when that record states the same figure, publisher and read day.
 */
export function listedVenuePintEvidence(
  listed: ComparablePintVenue,
  record: ComparablePintVenue | undefined,
  now?: number,
) {
  const own = selectedVenuePintEvidence(listed, now);
  if (own.cheapestPint?.trim() || !record || record.cheapestPrice !== listed.cheapestPrice) return own;
  const named = selectedVenuePintEvidence(record, now);
  const readDay = (at: string | undefined) => at ? priceRowReadDay({ scraped_at_values: at }) : null;
  const sameRead = Boolean(own.priceSource?.trim()) && named.priceSource === own.priceSource &&
    readDay(own.priceObservedAt) !== null && readDay(named.priceObservedAt) === readDay(own.priceObservedAt);
  return sameRead && named.cheapestPint?.trim()
    ? { ...own, cheapestPint: named.cheapestPint, measure: own.measure ?? named.measure }
    : own;
}

/** Other drink lenses retain their own serving and ranking rules. */
export function comparableLensPrice(price: MapLensPrice, venue: Venue): number | null {
  if (price.category !== "beer") return price.priceGbp;
  return comparablePint({
    cheapestPrice: price.priceGbp,
    priceSource: price.source === "community" ? "Corroborated community price"
      : price.sourceUrl ?? (price.source === "listed-menu" ? "Listed menu price" : undefined),
    anchorLabel: price.source === "sourced-anchor" ? venue.anchorLabel : undefined,
  });
}

/** Compare the selected figure with evidence belonging to that same figure. */
export function selectedComparableVenuePint(
  venue: ComparablePintVenue,
  signal?: ComparablePintSignal | null,
  allowVenueContributor = true,
  now?: number,
) {
  if (!isPubVenueKind(venue.kind) && !(venue.kind === "bar" && venue.legacyOsmBar === true)) {
    return null;
  }
  const price = signal?.latestContributorPrice ??
    (allowVenueContributor ? venue.latestContributorPrice : null);
  if (price != null) {
    const at = signal?.latestContributorPrice != null
      ? signal.latestContributorAt
      : venue.latestContributorAt;
    const observed = typeof at === "number"
      ? Number.isFinite(new Date(at).getTime()) ? new Date(at).toISOString() : null
      : at;
    return {
      cheapestPrice: price,
      priceSource: "Corroborated Pint Drop",
      priceObservedAt: observed,
    };
  }
  const sourced = venue.sourcedPrice;
  if (sourced) return {
    cheapestPrice: venue.cheapestPrice,
    priceSource: sourced.sourceLabel,
    priceObservedAt: sourced.observedAt,
  };
  return {
    cheapestPrice: venue.cheapestPrice,
    ...selectedVenuePintEvidence(venue, now),
    anchorLabel: venue.anchorLabel,
  };
}

/** Compare the selected figure with its own complete evidence. */
export function comparableVenuePint(
  venue: ComparablePintVenue,
  signal?: ComparablePintSignal | null,
  allowVenueContributor = true,
  now?: number,
): number | null {
  const selected = selectedComparableVenuePint(venue, signal, allowVenueContributor, now);
  return selected ? comparablePint(selected) : null;
}

/** Find a comparable pint when the selected listing has another serving. */
export function comparablePintAlternative(venue: ComparablePintVenue, signal?: ComparablePintSignal | null): number | null {
  const evidence = selectedComparableVenuePint(venue, signal, false);
  const selected = evidence ? comparablePint(evidence) : null;
  const alternatives = (venue.prices ?? []).map((row) => comparablePint({
    cheapestPrice: row.price_gbp, priceSource: row.pub_url, measure: row.measure, cheapestPint: row.pint_name,
  })).filter((price): price is number => price !== null);
  if (selected !== null) alternatives.push(selected);
  if (venue.cheapestPint?.trim()) {
    const named = selectedComparableVenuePint({ ...venue, prices: [] }, signal, false);
    const namedPrice = named ? comparablePint(named) : null;
    if (namedPrice !== null) alternatives.push(namedPrice);
  }
  return alternatives.length ? Math.min(...alternatives) : null;
}

export type PintCapQualification = "match" | "over" | "unknown" | "not-pint" | "off";

export function pintCapQualification(
  venue: ComparablePintVenue,
  maxPrice: number,
  signal?: Parameters<typeof comparableVenuePint>[1],
  allowVenueContributor = true,
): PintCapQualification {
  if (!hasPintPriceCap(maxPrice)) return "off";
  return qualifyPintPrice(venue, maxPrice, signal, allowVenueContributor);
}

/** A resolved threshold is always a real price, including £10 from search. */
export function qualifyPintPrice(
  venue: ComparablePintVenue,
  maxPrice: number,
  signal?: Parameters<typeof comparableVenuePint>[1],
  allowVenueContributor = true,
): PintCapQualification {
  const selected = selectedComparableVenuePint(venue, signal, allowVenueContributor);
  if (!selected) return "not-pint";
  const price = comparablePint(selected);
  return price === null ? "unknown" : price <= maxPrice ? "match" : "over";
}
