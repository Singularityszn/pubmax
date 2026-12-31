import type { Route } from "next";
import { newestRead } from "@/lib/answerFirst";
import { namedLegacyPintPriceSource } from "@/lib/drinks";
import { NIGHT_AREAS, type NightArea } from "@/lib/nightAreas";
import { PRODUCTION_SITE_ORIGIN } from "@/lib/siteUrlConfig.mjs";
import { venueAreaClaim } from "@/lib/venueTruth";
import type { Venue } from "@/lib/venues";

// One seam for every governed priced landing page. The drink-brand family and
// the brand-by-area family are two views of one contract, so the cheapest-first
// order, the publication floors, the "null means unpublishable" rule, the
// publisher disclosure and the JSON-LD shape live here once. A second copy of
// any of them is how two pages come to answer one question two ways.

/** The ONE publisher resolver every priced landing row shares. */
export type PricedLandingPublisher = NonNullable<
  ReturnType<typeof namedLegacyPintPriceSource>
>;

export type PricedLandingRow = {
  rank: number;
  venueId: string;
  venueName: string;
  /** The recorded address or locality that distinguishes this branch. */
  branchAddress?: string;
  borough: string;
  nearbyArea?: string;
  pintName: string;
  priceGbp: number;
  publisher: PricedLandingPublisher | null;
  /** The instant this row's price was last read at its source. Absent or null when it records none. */
  observedAt?: string | null;
  /** The pub's map position, for structured data. */
  latitude?: number;
  longitude?: number;
};

/** A candidate row before ranking. Rank is assigned by this module alone. */
export type PricedLandingCandidate = Omit<PricedLandingRow, "rank">;

export function pricedLandingAddress(venue: Venue): string | undefined {
  return venue.address?.trim() || venue.locality?.trim() || undefined;
}

/** Preserve the recorded borough when a ranked pub is only near the area. */
export function qualifyAreaCandidate(
  candidate: PricedLandingCandidate,
  venue: Venue,
  area: NightArea,
): PricedLandingCandidate {
  const branchAddress = candidate.branchAddress || pricedLandingAddress(venue);
  const row = branchAddress ? { ...candidate, branchAddress } : candidate;
  const borough = candidate.borough.trim().toLowerCase();
  if ([area.name, ...area.aliases].some((name) => name.toLowerCase() === borough)) return row;
  return venueAreaClaim(venue, [area]).relation === "nearby"
    ? { ...row, nearbyArea: area.name }
    : row;
}

export function nearbyAreaSuffix(row: PricedLandingRow): string {
  return row.nearbyArea ? `, near ${row.nearbyArea}` : "";
}

/** Every published family and the floor it must clear. One table, no drift. */
export const PRICED_LANDING_PUBLICATION_FLOORS = {
  "drink-brand": 20,
  // One kind of drink across London (wine, cocktails), on the brand floor.
  "drink-category": 20,
  // That drink in one borough. Five pubs, above the beer place floor, because
  // glass sizes differ and three rows would compare little.
  "drink-category-place": 5,
  "drink-brand-area": 10,
  // The area root, any pint (captain, 30 Oct 2026, SEO audit #2126 finding 17).
  area: 15,
  // One beer in one borough or near one station. Three priced pubs make a
  // comparison rather than a single listing.
  "drink-brand-place": 3,
  // A UK city outside London, any pint: the brand-by-area floor, so a smaller
  // city with ten priced pubs still answers for itself.
  city: 10,
  // One beer in one UK city, on the place floor.
  "city-drink": 3,
  // One beer in one UK or Irish town. Ten pubs, so a town adds only the beers
  // people compare and no thin page.
  "town-drink": 10,
} as const;

export type PricedLandingFamily = keyof typeof PRICED_LANDING_PUBLICATION_FLOORS;

/** Rows a page may print. A page never prints more than it can rank honestly. */
const PRICED_LANDING_ROW_LIMIT = 20;

/** Cheapest first, then name, then id, so one dataset gives one order. */
function comparePricedLandingRows(
  left: PricedLandingCandidate,
  right: PricedLandingCandidate,
): number {
  return (
    left.priceGbp - right.priceGbp ||
    left.venueName.localeCompare(right.venueName) ||
    left.venueId.localeCompare(right.venueId)
  );
}

export type PublishablePricedRows = {
  /** The full deduplicated sample, before the display cap. */
  ranked: readonly PricedLandingCandidate[];
  /** Every candidate that cleared the floor, not only the printed ones. */
  totalPricedVenues: number;
  rows: [PricedLandingRow, ...PricedLandingRow[]];
};

/**
 * The one place "not publishable" is decided. `null` means no page exists, so
 * the route, generateStaticParams and the sitemap cannot disagree.
 */
export function publishablePricedRows(
  family: PricedLandingFamily,
  candidates: readonly PricedLandingCandidate[],
): PublishablePricedRows | null {
  // One pub counts once, at its cheapest row. Sorting before the dedupe makes
  // that independent of the order the candidates arrived in, and it keeps the
  // floor honest: a pub listed twice must never buy a page.
  const cheapestPerVenue = new Map<string, PricedLandingCandidate>();
  for (const candidate of [...candidates].sort(comparePricedLandingRows)) {
    if (!cheapestPerVenue.has(candidate.venueId)) {
      cheapestPerVenue.set(candidate.venueId, candidate);
    }
  }

  const ranked = [...cheapestPerVenue.values()];
  if (ranked.length < PRICED_LANDING_PUBLICATION_FLOORS[family]) return null;

  const rows = ranked
    .slice(0, PRICED_LANDING_ROW_LIMIT)
    .map((row, index) => ({ ...row, rank: index + 1 }));
  const [firstRow, ...restRows] = rows;
  if (!firstRow) return null;

  return {
    ranked,
    totalPricedVenues: ranked.length,
    rows: [firstRow, ...restRows],
  };
}

/**
 * The venue ids a `?sel=` arrival can resolve, or null when nobody could tell.
 *
 * The map loads only the opening viewport cells first, while the server-side
 * selection gate reads every published cell. `null` is a read that could not
 * answer, and it may never read as "nothing is selectable": both lead to the
 * same safe link, but only one of them is a fact about the map.
 * `lib/mapEagerVenueIndex.server.ts` is the one reader behind it.
 */
export type MapSelectableVenueIds = ReadonlySet<string> | null;

/**
 * The cheapest listed row the map can actually OPEN, or null when it can open
 * none of them. Rows arrive cheapest-first, so the first selectable row is the
 * cheapest selectable row; the ranked list itself never moves.
 */
export function pricedLandingMapArrivalRow(
  rows: readonly PricedLandingRow[],
  selectable: MapSelectableVenueIds,
): PricedLandingRow | null {
  if (!selectable) return null;
  return rows.find((row) => selectable.has(row.venueId)) ?? null;
}

/**
 * The ONE map destination a priced landing page may link to. A pub is named
 * only when the map can resolve it; otherwise the link carries the brand alone,
 * because a `sel` the map drops is a promise the arrival cannot keep. No
 * `?drink=beer`: `decodeDrinkLens` already fills the category from the brand
 * (`lib/crawlUrl.ts`), and `PubMap` excludes beer from the selected lens, so
 * the query would not select a lens.
 */
export function pricedLandingMapHref(input: {
  brandSlug: string;
  venueId?: string | null;
  log?: boolean;
}): Route {
  const params = new URLSearchParams();
  if (input.venueId) params.set("sel", input.venueId);
  params.set("brand", input.brandSlug);
  if (input.log) params.set("log", "1");
  return `/map?${params.toString()}`;
}

export type PricedLandingMapCta = { href: Route; label: string };

/**
 * The brand-by-area arrival: ONE decision answers both the destination and the
 * words. When the map can open the row, the link says so and names the pint it
 * opens; when it cannot, the link carries the brand and the area alone and the
 * words stop promising a pub. A second predicate deciding "did we get a pub"
 * is exactly how a label comes to describe a link it no longer matches.
 */
export function pricedLandingAreaMapCta(input: {
  brandSlug: string;
  brandLabel: string;
  row: PricedLandingRow;
  selectable: MapSelectableVenueIds;
}): PricedLandingMapCta {
  const venueId =
    pricedLandingMapArrivalRow([input.row], input.selectable)?.venueId ?? null;

  return {
    href: pricedLandingMapHref({ brandSlug: input.brandSlug, venueId }),
    label: venueId
      ? `Show the cheapest ${input.brandLabel} on the map`
      : `Find ${input.brandLabel} on the map`,
  };
}

/**
 * The log arrival: ONE decision answers both the destination and the words, on
 * both surfaces that offer it. A ROW may say "this price" only while its own
 * pub is named, because a brand-only href opens the map's own picker instead. A
 * HERO is about the brand rather than about one row, so it names the brand
 * whichever href it gets, and that sentence stays true either way.
 */
export function pricedLandingLogCta(input: {
  brandSlug: string;
  brandLabel: string;
  venueId?: string | null;
  surface?: "row" | "hero";
}): PricedLandingMapCta {
  const venueId = input.venueId || null;
  const brandWording = `Log a ${input.brandLabel} pint price`;
  return {
    href: pricedLandingMapHref({
      brandSlug: input.brandSlug,
      venueId,
      log: true,
    }),
    label:
      input.surface === "hero" || !venueId ? brandWording : "Log this price",
  };
}

export type PricedLandingBrandAreaLink = { href: Route; label: string };

/** The brand page's inbound links to published `/area/{slug}/drink/{brand}` pairs. */
export function pricedLandingBrandAreaLinks(
  brandSlug: string,
  pairs: readonly { brandSlug: string; areaSlug: string; areaName: string }[],
): PricedLandingBrandAreaLink[] {
  return pairs
    .filter((pair) => pair.brandSlug === brandSlug)
    .map((pair) => ({
      href: `/area/${encodeURIComponent(pair.areaSlug)}/drink/${encodeURIComponent(brandSlug)}` as Route,
      label: pair.areaName,
    }));
}

/** Publisher disclosure copy. `docs/VOICE.md` governs both sentences. */
export function formatPricedLandingPublisherStatus(
  publisher: PricedLandingPublisher | null,
): string {
  return publisher ? `Publisher: ${publisher.label}` : "Publisher not recorded";
}

/** Says how many of the priced pubs a page is actually showing. */
export function pricedLandingCountLabel(
  totalPricedVenues: number,
  shownRowCount: number,
): string {
  return totalPricedVenues > shownRowCount
    ? `Showing ${shownRowCount} of ${totalPricedVenues} pubs`
    : `${totalPricedVenues} pubs`;
}

function validVenuePoint(venue: Venue): boolean {
  return Number.isFinite(venue.latitude) && Number.isFinite(venue.longitude);
}

// One venue is assigned to one area for the life of a process. Without the memo
// the assignment is recomputed per venue per (area x brand) pair, which is
// roughly 1.5M haversines for one sitemap request.
const areaAssignments = new WeakMap<
  readonly NightArea[],
  Map<string, NightArea | null>
>();

/** Assign one venue to its nearest containing area across the supplied catalogue. */
export function assignVenueToNightArea(
  venue: Venue,
  areas: readonly NightArea[] = NIGHT_AREAS,
): NightArea | null {
  let cached = areaAssignments.get(areas);
  if (!cached) {
    cached = new Map();
    areaAssignments.set(areas, cached);
  }
  const held = cached.get(venue.id);
  if (held !== undefined) return held;

  const assigned = !validVenuePoint(venue)
    ? null
    : nightAreaForPoint(venue.longitude, venue.latitude, areas);

  cached.set(venue.id, assigned);
  return assigned;
}

/**
 * The nearest containing area for one point, memo-free.
 *
 * `assignVenueToNightArea` keys its memo on a venue id, which is right for the
 * curated index (a bounded, stable set) and wrong for anything with an
 * EPHEMERAL id - a provider event id would leave one permanent entry per
 * listing the process has ever served. Callers holding a point rather than a
 * catalogued venue ask here.
 */
export function nightAreaForPoint(
  longitude: number,
  latitude: number,
  areas: readonly NightArea[] = NIGHT_AREAS,
): NightArea | null {
  // ONE geometry, two readings. `venueAreaClaim` (lib/venueTruth.ts) owns the
  // nearest-containing-disc rule and also says how STRONG the claim is; this
  // function is the routing half, which asks only which area a pub is listed
  // under and is unchanged by the strength. A surface that PRINTS the area name
  // asks for the claim instead, because the radius is how far the list reaches
  // and not a statement that a pub is in that place.
  const claim = venueAreaClaim({ longitude, latitude }, areas);
  return claim.area === null ? null : (claim.area as NightArea);
}

type PricedLandingListNode = {
  "@context": "https://schema.org";
  "@type": "BreadcrumbList" | "ItemList";
  name?: string;
  numberOfItems?: number;
  itemListOrder?: string;
  dateModified?: string;
  itemListElement: Array<{
    "@type": "ListItem";
    position: number;
    name: string;
    item?: string | ReturnType<typeof pubItem>;
    url?: string;
  }>;
};

type PricedLandingFaqNode = {
  "@context": "https://schema.org";
  "@type": "FAQPage";
  mainEntity: Array<{ "@type": "Question"; name: string; acceptedAnswer: { "@type": "Answer"; text: string } }>;
};

export function faqPageJsonLd(faq: ReadonlyArray<{ question: string; answer: string }>): PricedLandingFaqNode {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: faq.map((item) => ({
      "@type": "Question",
      name: item.question,
      acceptedAnswer: { "@type": "Answer", text: item.answer },
    })),
  };
}

/** The breadcrumb, the ranked list, then an FAQ when the page has one. */
export type PricedLandingJsonLd = [PricedLandingListNode, PricedLandingListNode, ...PricedLandingFaqNode[]];

type JsonLdRow = Pick<PricedLandingRow, "rank" | "venueName" | "venueId"> &
  Partial<Pick<PricedLandingRow, "branchAddress" | "latitude" | "longitude" | "observedAt">>;

function pubItem(row: JsonLdRow) {
  const url = `${PRODUCTION_SITE_ORIGIN}/pubs/${encodeURIComponent(row.venueId)}`;
  const geo = Number.isFinite(row.latitude) && Number.isFinite(row.longitude)
    ? { geo: { "@type": "GeoCoordinates" as const, latitude: row.latitude as number, longitude: row.longitude as number } }
    : {};
  return {
    "@type": "BarOrPub" as const,
    "@id": url,
    name: row.venueName,
    url,
    ...(row.branchAddress ? { address: row.branchAddress } : {}),
    ...geo,
  };
}

/**
 * One JSON-LD shape for every priced landing page: the breadcrumb, the ranked
 * pubs as BarOrPub items dated by their newest listed price, and an FAQ when
 * the page answers questions in its copy.
 */
export function pricedLandingJsonLd(input: {
  breadcrumb: ReadonlyArray<{ name: string; path: string }>;
  listName: string;
  rows: readonly JsonLdRow[];
  faq?: ReadonlyArray<{ question: string; answer: string }>;
  /** The page's newest listed price, when the rows do not carry their own dates. */
  dateModified?: string | null;
}): PricedLandingJsonLd {
  const dateModified = input.dateModified ?? newestRead(input.rows.map((row) => row.observedAt));
  const nodes: PricedLandingJsonLd = [
    {
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: input.breadcrumb.map((crumb, index) => ({
        "@type": "ListItem" as const,
        position: index + 1,
        name: crumb.name,
        item: `${PRODUCTION_SITE_ORIGIN}${crumb.path}`,
      })),
    },
    {
      "@context": "https://schema.org",
      "@type": "ItemList",
      name: input.listName,
      numberOfItems: input.rows.length,
      itemListOrder: "https://schema.org/ItemListOrderAscending",
      ...(dateModified ? { dateModified } : {}),
      itemListElement: input.rows.map((row) => {
        const item = pubItem(row);
        return { "@type": "ListItem" as const, position: row.rank, name: row.venueName, url: item.url, item };
      }),
    },
  ];
  if (input.faq?.length) {
    nodes.push(faqPageJsonLd(input.faq));
  }
  return nodes;
}
