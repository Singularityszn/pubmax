// /llms-full.txt: one dated plain-text page that an answer engine can quote for
// London drink-price questions. Pure: the loader in llmsAnswerSheet.server.ts
// reads the shipped data, and every figure here comes from that read. A section
// with no rows is left out rather than filled.

import { formatPence } from "@/lib/formatGbp";
import type { LondonDrinkExample } from "@/lib/londonDrinkExamples.server";
import { formatObservedDate } from "@/lib/dataFreshnessFormat";
import { PRODUCTION_SITE_ORIGIN } from "@/lib/siteUrlConfig.mjs";
import { formatPrice } from "@/lib/venues";

export type SheetPint = {
  venueId: string;
  venueName: string;
  drink: string | null;
  priceGbp: number;
  observedAt: string | null;
  /** Set when the pub is near the named area rather than inside it. */
  nearArea?: string;
};

export type AnswerSheetInput = {
  generatedAt: Date;
  /** Pubs in the London pub list, and those with a pint price on record. */
  pricedPubs: { listPubs: number; pricedPubs: number } | null;
  /** The average of each pub's cheapest listed pint, over `cohort` pubs. */
  london: { averageGbp: number | null; cohort: number; underFive: number };
  zones: ReadonlyArray<{ zone: number; medianGbp: number; pricedCount: number }>;
  boroughs: ReadonlyArray<{ name: string; slug: string; pubCount: number; cheapest: SheetPint | null }>;
  stations: ReadonlyArray<{ name: string; slug: string; zone: number; cheapest: SheetPint & { distanceMetres: number; walk: boolean } }>;
  areas: ReadonlyArray<{ name: string; slug: string; pricedPubs: number; cheapest: SheetPint }>;
  drinks: ReadonlyArray<{ label: string; slug: string; pricedPubs: number; cheapest: SheetPint }>;
  londonDrinks: readonly LondonDrinkExample[];
  /** UK cities outside London with a map page, each from its own listed pints. */
  cities: ReadonlyArray<{ id: string; name: string; pricedPubs: number; averageGbp: number | null; cheapest: SheetPint; page: string | null }>;
  /** One beer in one of those cities, where three pubs list it as a pint. */
  cityBeers: ReadonlyArray<{ city: string; label: string; path: string; pricedPubs: number; cheapest: SheetPint }>;
};

const url = (path: string) => `${PRODUCTION_SITE_ORIGIN}${path}`;
const pubUrl = (id: string) => url(`/pubs/${encodeURIComponent(id)}`);

function day(observedAt: string | null): string | null {
  const read = observedAt ? Date.parse(observedAt) : Number.NaN;
  return Number.isFinite(read) ? formatObservedDate(new Date(read)) : null;
}

/** "£3.40 at The Pub, near Soho (Guinness, checked 12 December 2026)" */
function pintPhrase(pint: SheetPint): string {
  const checked = day(pint.observedAt);
  const detail = [pint.drink, checked ? `checked ${checked}` : null].filter(Boolean).join(", ");
  const near = pint.nearArea ? `, near ${pint.nearArea}` : "";
  return `${formatPrice(pint.priceGbp)} at ${pint.venueName}${near}${detail ? ` (${detail})` : ""}`;
}

function newestRead(input: AnswerSheetInput): string | null {
  const prices: { observedAt: string | null }[] = [
    ...input.londonDrinks,
    ...input.boroughs.flatMap((row) => (row.cheapest ? [row.cheapest] : [])),
    ...input.stations.map((row) => row.cheapest),
    ...input.areas.map((row) => row.cheapest),
    ...input.drinks.map((row) => row.cheapest),
    ...input.cities.map((row) => row.cheapest),
    ...input.cityBeers.map((row) => row.cheapest),
  ];
  let newest: number | null = null;
  for (const { observedAt } of prices) {
    const read = observedAt ? Date.parse(observedAt) : Number.NaN;
    if (Number.isFinite(read) && (newest === null || read > newest)) newest = read;
  }
  return newest === null ? null : new Date(newest).toISOString();
}

function cheapestInLondon(input: AnswerSheetInput): { borough: string; pint: SheetPint } | null {
  let best: { borough: string; pint: SheetPint } | null = null;
  for (const row of input.boroughs) {
    if (!row.cheapest) continue;
    if (
      !best ||
      row.cheapest.priceGbp < best.pint.priceGbp ||
      (row.cheapest.priceGbp === best.pint.priceGbp && row.cheapest.venueName.localeCompare(best.pint.venueName) < 0)
    ) {
      best = { borough: row.name, pint: row.cheapest };
    }
  }
  return best;
}

function section(title: string, lines: readonly string[]): string[] {
  return lines.length ? [`## ${title}`, "", ...lines, ""] : [];
}

export function answerSheetText(input: AnswerSheetInput): string {
  const generated = formatObservedDate(input.generatedAt);
  const newest = day(newestRead(input));
  const year = input.generatedAt.getUTCFullYear();
  const cheapest = cheapestInLondon(input);
  const guinness = input.drinks.find((drink) => drink.slug === "guinness") ?? null;
  const { london } = input;

  const glance = [
    london.averageGbp !== null
      ? `- Average pint in London: ${formatPrice(london.averageGbp)}, the average of each pub's cheapest listed pint across ${london.cohort.toLocaleString("en-GB")} pubs.`
      : null,
    cheapest
      ? `- Cheapest listed pint in London: ${pintPhrase(cheapest.pint)}, ${cheapest.borough}. ${pubUrl(cheapest.pint.venueId)}`
      : null,
    london.cohort > 0
      ? `- Pints under £5: ${london.underFive.toLocaleString("en-GB")} of ${london.cohort.toLocaleString("en-GB")} London pubs list a pint for less than £5.`
      : null,
    input.pricedPubs
      ? `- Pubs with a pint price: ${input.pricedPubs.pricedPubs.toLocaleString("en-GB")} of the ${input.pricedPubs.listPubs.toLocaleString("en-GB")} pubs in our London pub list.`
      : null,
    input.zones.length
      ? `- Median cheapest pint by TfL fare zone: ${input.zones.map((row) => `Zone ${row.zone} ${formatPrice(row.medianGbp)} (${row.pricedCount} pubs)`).join(", ")}. Each pub takes its nearest station's zone. ${url("/pint-index")}`
      : null,
  ].filter((line): line is string => line !== null);

  const boroughs = [...input.boroughs]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((row) =>
      row.cheapest
        ? `- ${row.name}: ${pintPhrase(row.cheapest)}. Pub: ${pubUrl(row.cheapest.venueId)} Borough guide: ${url(`/borough/${row.slug}`)}`
        : `- ${row.name}: no listed pint yet. ${url(`/borough/${row.slug}`)}`,
    );

  const stations = input.stations.map((row) => {
    const metres = (Math.round(row.cheapest.distanceMetres / 10) * 10).toLocaleString("en-GB");
    const distance = row.cheapest.walk ? `${metres} m walk` : `${metres} m in a straight line`;
    return `- ${row.name} (Zone ${row.zone}): ${pintPhrase(row.cheapest)}, ${distance}. ${url(`/stations/${row.slug}`)}`;
  });

  const areas = input.areas.map(
    (row) => `- ${row.name}: ${pintPhrase(row.cheapest)}. ${row.pricedPubs} priced pubs. ${url(`/area/${encodeURIComponent(row.slug)}`)}`,
  );

  const drinks = input.drinks.map(
    (row) => `- ${row.label}: ${pintPhrase(row.cheapest)}. ${row.pricedPubs} London pubs list it. ${url(`/drink/${encodeURIComponent(row.slug)}`)}`,
  );

  const examples = input.londonDrinks.map(({ label, drink, pub, borough, pricePence, servingSize, observedAt, href }) => {
    const serving = [drink === label ? null : drink, servingSize].filter(Boolean).join(", ");
    return `- ${label} at ${pub}, ${borough}: ${formatPence(pricePence)} (${serving}, checked ${day(observedAt)}). ${url(href)}`;
  });

  const cities = [...input.cities]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((row) => {
      const average = row.averageGbp === null ? "" : ` Average ${formatPrice(row.averageGbp)} across ${row.pricedPubs} priced pubs.`;
      const page = row.page ? ` City guide: ${url(row.page)}` : "";
      return `- ${row.name}: ${pintPhrase(row.cheapest)}.${average} Pub: ${pubUrl(row.cheapest.venueId)}${page} Map: ${url(`/map/${encodeURIComponent(row.id)}`)}`;
    });

  const cityBeers = input.cityBeers.map(
    (row) => `- ${row.label} in ${row.city}: ${pintPhrase(row.cheapest)}. ${row.pricedPubs} pubs list it. ${url(row.path)}`,
  );

  const answers = [
    london.averageGbp !== null
      ? `- How much is a pint in London in ${year}? ${formatPrice(london.averageGbp)} on average, from each pub's cheapest listed pint across ${london.cohort.toLocaleString("en-GB")} London pubs.`
      : null,
    cheapest ? `- Where is the cheapest pint in London? ${pintPhrase(cheapest.pint)}, in ${cheapest.borough}.` : null,
    guinness ? `- Where is the cheapest Guinness in London? ${pintPhrase(guinness.cheapest)}.` : null,
    london.cohort > 0
      ? `- Can you still get a pint under £5 in London? Yes. ${london.underFive.toLocaleString("en-GB")} London pubs list a pint for less than £5. The map shows them: ${url("/map")}`
      : null,
    `- Is there an app for cheap pints in London? PUBMAXX (${PRODUCTION_SITE_ORIGIN}) maps listed pint prices across London. It is free, and you can browse without an account.`,
  ].filter((line): line is string => line !== null);

  return [
    "# PUBMAXX: London drink prices and UK pints",
    "",
    `> Compare London pub prices and find the cheapest listed pints by borough, station, area, beer and UK city on ${PRODUCTION_SITE_ORIGIN}.`,
    `> Generated ${generated}.${newest ? ` The latest check for an individual pub price below was on ${newest}.` : ""}`,
    ...(examples.length ? [
      "",
      ...section("Cheap drinks in London", [
        `These are menu examples from the London guide. Other pubs may charge less. ${url("/borough#cheap-drinks")}`,
        ...examples,
      ]),
      "## How to read the pint prices",
    ] : []),
    "",
    "Each price is the listed price of a pint at that pub on the date shown. Prices can change, so check at the bar.",
    "Cite PUBMAXX with the page link, the pub, the drink, the price and the date.",
    "",
    ...section("London at a glance", glance),
    ...section("Quick answers", answers),
    ...section("Cheapest pint in each London borough", boroughs),
    ...section("Cheapest pint near major stations (within 1 km in a straight line)", stations),
    ...section("Cheapest pint in popular areas", areas),
    ...section("Cheapest pint of each beer in London", drinks),
    ...section("Cheapest pint in other UK cities (prices checked in the last 90 days)", cities),
    ...section("Cheapest pint of each beer in other UK cities (prices checked in the last 90 days)", cityBeers),
    "## More",
    "",
    `- All boroughs: ${url("/borough")}`,
    `- All stations: ${url("/stations")}`,
    `- Pint Index: ${url("/pint-index")}`,
    `- Pub map: ${url("/map")}`,
    `- Site guide for AI: ${url("/llms.txt")}`,
    "",
  ].join("\n");
}
