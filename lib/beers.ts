// Canonical beer brands — a small, deterministic vocabulary that maps the messy
// dataset `pint_name` strings (478 variants like "GUINNESS", "Guinness",
// "BEVERTOWN NECK OIL", "ESTRELLA DAMM") onto a stable set of ids, so the map can
// answer "which pubs pour my favourite pint, and how cheaply?".
//
import { isComparablePintServing } from "@/lib/comparablePint.mjs";
import { newestPintRowPrices } from "@/lib/newestBeerPrice";
import { isLivePintPriceRow } from "@/lib/priceRowEligibility.mjs";
import { legacyPintPriceObservedAt, namedLegacyPintPriceSource } from "@/lib/legacyPriceEvidence.mjs";
import type { PricedVenue } from "@/lib/priceUpdates";
import type { Venue, VenuePrice } from "@/lib/venues";

export type Beer = {
  id: string;
  label: string;
  // Extra substrings that also resolve to this beer. Matched (like the label)
  // against the normalised pint name, so include short/common spellings and
  // obvious misspellings seen in the data (e.g. "bevertown").
  aliases?: string[];
  /** Exact menu labels for the same pint. Search aliases never supply a price. */
  pintNames?: string[];
  // Different beers whose printed names contain this beer's label or alias.
  otherBeers?: string[];
  // Typical UK draught ABV (%). Optional — honestly unknown when absent.
  abv?: number;
};

export const BEER_PLACE_ALIAS = "camden";

// The ~20 most common London draught pints by dataset row-count. Order is only
// cosmetic (the picker renders in this order); identity is the `id`.
// ABV values are typical UK retail/draught strengths (researched).
export const BEERS: Beer[] = [
  {
    id: "guinness", label: "Guinness", abv: 4.2,
    pintNames: [
      "Guinness, Dublin", "Guinness Stout", "Guinness, Stout",
      "Guinness Stout Keg", "Guinness Draught", "St. James’ Gate Guinness Stout Dublin 4.2%",
    ],
  },
  { id: "amstel", label: "Amstel", abv: 4.0, pintNames: ["Amstel Lager", "Amstel Draught"] },
  {
    id: "estrella", label: "Estrella", aliases: ["estrella damm"],
    otherBeers: ["estrella galicia"], abv: 4.6,
    pintNames: ["Estrella Damm", "Estrella Damm Lager"],
  },
  {
    id: "peroni", label: "Peroni", abv: 5.0,
    pintNames: [
      "Peroni Nastro Azzurro", "Peroni Nastro Azzuro", "Peroni Nastro Azzurro Lager",
      "Peroni Nastro Azzurro Lager Keg",
    ],
  },
  {
    id: "neck-oil", label: "Neck Oil", aliases: ["neck oil", "beavertown", "bevertown"],
    otherBeers: ["beavertown gamma ray", "beavertown gammaray", "beavertown satellite"], abv: 4.3,
    pintNames: [
      "Beavertown Neck Oil", "Bevertown Neck Oil", "Beaver Town Neck Oil",
      "Beavertown - Neck Oil", "Neck Oil IPA", "Beavertown Neck Oil IPA",
      "Neck Oil (Sessions IPA)", "Beavertown Neck Oil Session IPA Tottenham 4.3%", "Beavertown Neck Oil Session IPA",
      "Neck Oil Session IPA",
    ],
  },
  { id: "birra-moretti", label: "Birra Moretti", aliases: ["moretti"], abv: 4.6, pintNames: ["Moretti", "Birra Moretti Lager", "Moretti (pint)"] },
  {
    id: "madri", label: "Madrí", aliases: ["madri"], abv: 4.6,
    pintNames: ["Madri", "Madri Lager", "Madrí Lager", "Madrí Excepcional", "Madri Excepcional", "Madrí Excepcional Lager", "Madri Excepcional Lager"],
  },
  { id: "pravha", label: "Pravha", abv: 4.0, pintNames: ["Pravha 4%"] },
  { id: "carling", label: "Carling", abv: 4.0, pintNames: ["Carling Lager"] },
  { id: "fosters", label: "Fosters", aliases: ["foster's"], abv: 4.0, pintNames: ["Foster's", "Foster’s"] },
  { id: "corona", label: "Corona", abv: 4.5, pintNames: ["Corona Extra"] },
  { id: "budweiser", label: "Budweiser", otherBeers: ["budweiser budvar"], abv: 4.8 },
  { id: "carlsberg", label: "Carlsberg", otherBeers: ["carlsberg britvic"], abv: 3.8, pintNames: ["Carlsberg Pilsner", "Carlsberg Lager"] },
  { id: "stella-artois", label: "Stella Artois", aliases: ["stella"], abv: 4.6, pintNames: ["Stella", "Stella Artois Lager"] },
  { id: "san-miguel", label: "San Miguel", abv: 5.0, pintNames: ["San Miguel Lager"] },
  {
    id: "asahi", label: "Asahi", abv: 5.2,
    pintNames: [
      "Asahi Super Dry", "Asahi Super “Dry”", "Asahi Super Dry Draught",
      "Asahi Super Dry Lager", "Asahi Super Dry Draught Lager Keg",
    ],
  },
  { id: "coors", label: "Coors", aliases: ["coors light"], abv: 4.0, pintNames: ["Coors Lager"] },
  {
    id: "camden-hells", label: "Camden Hells", aliases: ["camden hell", "hells lager", BEER_PLACE_ALIAS], abv: 4.6,
    pintNames: ["Camden Hells Lager", "Camden Hells, Lager", "Camden Hell", "Hells Lager"],
  },
  {
    id: "kronenbourg", label: "Kronenbourg", aliases: ["1664"],
    otherBeers: ["kronenbourg 1664 blanc", "1664 blanc"], abv: 5.0,
    pintNames: ["Kronenbourg 1664", "1664 Bière", "1664"],
  },
  { id: "leffe-blonde", label: "Leffe Blonde", aliases: ["leffe"], abv: 6.6 },
  { id: "bud-light", label: "Bud Light", abv: 3.5 },
];

// A name people search for can be ambiguous on a menu. Only a whole reviewed label prices a pint.
const pricedBeers = new Map(BEERS.flatMap((beer) =>
  [beer.label, ...(beer.pintNames ?? [])].map((label) => [label.toLowerCase(), beer] as const)));

export function beerForPrice(label: string): Beer | undefined {
  return pricedBeers.get(label.trim().toLowerCase().replace(/\s+/g, " "));
}

export function comparisonBeerName(label: string): string {
  return beerForPrice(label)?.label ?? label;
}

export function favoriteBeerForMapPrice(beerId: string | null, priceView: {
  drinkLens: boolean;
  spoonsValue: boolean;
}): Beer | undefined {
  if (priceView.drinkLens || priceView.spoonsValue) return undefined;
  return BEERS.find(({ id }) => id === beerId);
}

// Lowercase, trim, and collapse everything that isn't a letter/number/space into
// a single space so "Coors Light", "COORS-LIGHT" and "coors  light" all match.
function normalise(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

/** Normalised menu text without the beers that only share this beer's name. */
export function withoutOtherBeers(text: string, beerId: string): string {
  const others = BEERS.find(({ id }) => id === beerId)?.otherBeers ?? [];
  return others.reduce((rest, name) => rest.replaceAll(name, " "), text).trim();
}

// Map a raw dataset pint name to a canonical Beer id, or null if none matches.
// A beer matches when its normalised label OR any alias appears as a substring
// of the normalised pint name. Longer needles win, so "bud light" resolves to
// bud-light rather than budweiser, and "stella artois" beats bare "stella".
export function normalizeBeer(pintName: string): string | null {
  const hay = normalise(pintName);
  if (!hay) return null;

  let bestId: string | null = null;
  let bestLen = 0;
  for (const beer of BEERS) {
    const own = withoutOtherBeers(hay, beer.id);
    const needles = [beer.label, ...(beer.aliases ?? [])].map(normalise);
    for (const needle of needles) {
      if (needle && own.includes(needle) && needle.length > bestLen) {
        bestLen = needle.length;
        bestId = beer.id;
      }
    }
  }
  return bestId;
}

/** The beer `text` names and nothing else. A bare "camden" is the place, not the lager. */
export function beerNamed(text: string): Beer | null {
  const name = normalise(text);
  if (!name || name === BEER_PLACE_ALIAS) return null;
  return BEERS.find((beer) => [beer.label, ...(beer.aliases ?? [])].some((label) => normalise(label) === name)) ?? null;
}

// The cheapest known price for `beerId` at this venue, or null when the venue
// serves no matching pint (the "dim it" signal for the map). Null prices are
// ignored; a venue that only has price-less rows for the beer returns null.
function priceRowForBeer(venue: Venue, beerId: string): VenuePrice | null {
  if (venue.kind === "restaurant") return null;
  let best: VenuePrice | null = null;
  const matches = venue.prices.filter((row) => isLivePintPriceRow(row) && beerForPrice(row.pint_name)?.id === beerId);
  for (const price of newestPintRowPrices(matches)) {
    if (price.price_gbp === null || !Number.isFinite(price.price_gbp)) continue;
    if (best?.price_gbp == null || price.price_gbp < best.price_gbp) best = price;
  }
  return best;
}

export function priceForBeer(venue: Venue, beerId: string): number | null {
  return favoritePintPriceEvidence(venue, beerId)?.priceGbp ?? null;
}

export function favoritePintPriceEvidence(venue: Venue & Partial<Pick<PricedVenue, "sourcedPrice">>, beerId: string) {
  const priceGbp = venue.cheapestPrice;
  const hasSummaryPrice = !venue.sourcedPrice && priceGbp != null && Number.isFinite(priceGbp) && priceGbp > 0;
  const isContributorPrice = venue.latestContributorPrice === priceGbp;
  if (
    hasSummaryPrice && isContributorPrice && beerForPrice(venue.cheapestPint)?.id === beerId &&
    isComparablePintServing({ measure: "pint", cheapestPint: venue.cheapestPint })
  ) {
    return {
      priceGbp,
      publisher: { label: "Corroborated Pint Drop", url: null },
      observedAt: venue.latestContributorAt,
    };
  }
  if (!venue.prices.some(({ price_gbp }) => price_gbp != null)) {
    if (!hasSummaryPrice || isContributorPrice || beerForPrice(venue.cheapestPint)?.id !== beerId) return null;
    if (!isComparablePintServing({ measure: venue.measure, cheapestPint: venue.cheapestPint })) return null;
    const publisher = venue.priceSource?.trim();
    return {
      priceGbp,
      publisher: publisher ? { label: publisher, url: null } : null,
      observedAt: venue.priceObservedAt ?? null,
    };
  }
  const row = priceRowForBeer(venue, beerId);
  if (row?.price_gbp == null) return null;
  return {
    priceGbp: row.price_gbp,
    publisher: namedLegacyPintPriceSource(row),
    observedAt: legacyPintPriceObservedAt(row),
  };
}
