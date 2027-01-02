// /llms-full.txt: one dated plain-text page that an answer engine can quote for
// London drink-price questions. Pure: the loader in llmsAnswerSheet.server.ts
// reads the shipped data, and every figure here comes from that read. A section
// with no rows is left out rather than filled.

import { CONTACT_EMAIL } from "@/lib/siteContact";
import { currencyForVenueId, formatPence } from "@/lib/formatGbp";
import type { LondonDrinkExample } from "@/lib/londonDrinkExamples.server";
import { formatObservedDate } from "@/lib/dataFreshnessFormat";
import type { PintIndexSnapshot } from "@/lib/pintIndex";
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
  london: {
    index: { averageGbp: number | null; pubCount: number; window: PintIndexSnapshot["observationWindow"] };
    /** Each pub's cheapest listing, as shown on the About page. */
    averageGbp: number | null;
    cohort: number;
    /** The under-£5 comparison only counts pubs that the public can enter. */
    publicPubs: number;
    underFive: number;
  };
  zones: ReadonlyArray<{ zone: number; medianGbp: number; pricedCount: number }>;
  boroughs: ReadonlyArray<{ name: string; slug: string; pubCount: number; cheapest: SheetPint | null }>;
  stations: ReadonlyArray<{ name: string; slug: string; zone: number; cheapest: SheetPint & { distanceMetres: number; walk: boolean } }>;
  areas: ReadonlyArray<{ name: string; slug: string; pricedPubs: number; cheapest: SheetPint }>;
  drinks: ReadonlyArray<{ label: string; slug: string; pricedPubs: number; cheapest: SheetPint }>;
  /** A London page for a drink that is not a pint, from its own rows. */
  otherDrinks: ReadonlyArray<{ label: string; path: string; pricedPubs: number; medianPence: number | null; cheapest: SheetPint }>;
  londonDrinks: readonly LondonDrinkExample[];
  /** UK cities outside London with a map page, each from its own listed pints. */
  cities: ReadonlyArray<{ id: string; name: string; pricedPubs: number; averageGbp: number | null; cheapest: SheetPint; page: string | null }>;
  /** Other UK and Irish towns with a price page, each from its own listed pints. */
  towns: ReadonlyArray<{ name: string; pricedPubs: number; averageGbp: number | null; cheapest: SheetPint; page: string }>;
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
  return `${formatPrice(pint.priceGbp, currencyForVenueId(pint.venueId))} at ${pint.venueName}${near}${detail ? ` (${detail})` : ""}`;
}

function newestRead(input: AnswerSheetInput): string | null {
  const prices: { observedAt: string | null }[] = [
    ...input.londonDrinks,
    ...input.boroughs.flatMap((row) => (row.cheapest ? [row.cheapest] : [])),
    ...input.stations.map((row) => row.cheapest),
    ...input.areas.map((row) => row.cheapest),
    ...input.drinks.map((row) => row.cheapest),
    ...input.otherDrinks.map((row) => row.cheapest),
    ...input.cities.map((row) => row.cheapest),
    ...input.towns.map((row) => row.cheapest),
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
      (row.cheapest.priceGbp === best.pint.priceGbp &&
        (row.cheapest.venueName.localeCompare(best.pint.venueName) || row.name.localeCompare(best.borough)) < 0)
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
  const cheapest = cheapestInLondon(input);
  const guinness = input.drinks.find((drink) => drink.slug === "guinness") ?? null;
  const { london } = input;
  const { index } = london;
  const start = day(index.window?.start ?? null);
  const end = day(index.window?.end ?? null);
  const period = start && end ? ` from ${start} to ${end}` : "";
  const average = index.averageGbp !== null && index.pubCount > 0
    ? `The London Pint Index averages ${formatPrice(index.averageGbp)} across ${index.pubCount.toLocaleString("en-GB")} pubs. It uses the pint price each pub shows on the map${period}. ${url("/pint-index")}`
    : null;
  const budget = london.publicPubs > 0
    ? `Of the ${london.publicPubs.toLocaleString("en-GB")} London pubs open to everyone in our sample, ${london.underFive.toLocaleString("en-GB")} listed a pint under £5.`
    : null;

  const glance = [
    average ? `- ${average}` : null,
    london.averageGbp !== null
      ? `- Each pub's cheapest pint averages ${formatPrice(london.averageGbp)} in a separate sample of ${london.cohort.toLocaleString("en-GB")} London pubs. ${url("/about")}`
      : null,
    cheapest
      ? `- The lowest listing in our London borough guides is ${pintPhrase(cheapest.pint)}, ${cheapest.borough}. ${pubUrl(cheapest.pint.venueId)}`
      : null,
    budget ? `- ${budget}` : null,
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
        : `- No pint qualifies for the ${row.name} guide. ${url(`/borough/${row.slug}`)}`,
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

  const otherDrinks = input.otherDrinks.map((row) => {
    const middle = row.medianPence === null ? "" : ` The middle price is ${formatPence(row.medianPence)}.`;
    return `- ${row.label}: ${pintPhrase(row.cheapest)}. ${row.pricedPubs} London pubs list a price.${middle} ${url(row.path)}`;
  });

  const examples = input.londonDrinks.map(({ label, drink, pub, borough, pricePence, servingSize, observedAt, href }) => {
    const serving = [drink === label ? null : drink, servingSize].filter(Boolean).join(", ");
    return `- ${label} at ${pub}, ${borough}: ${formatPence(pricePence)} (${serving}, checked ${day(observedAt)}). ${url(href)}`;
  });

  const averageLine = (row: { averageGbp: number | null; pricedPubs: number; cheapest: SheetPint }) =>
    row.averageGbp === null ? "" : ` Average ${formatPrice(row.averageGbp, currencyForVenueId(row.cheapest.venueId))} across ${row.pricedPubs} priced pubs.`;
  const cities = [...input.cities]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((row) => {
      const page = row.page ? ` City guide: ${url(row.page)}` : "";
      return `- ${row.name}: ${pintPhrase(row.cheapest)}.${averageLine(row)} Pub: ${pubUrl(row.cheapest.venueId)}${page} Map: ${url(`/map/${encodeURIComponent(row.id)}`)}`;
    });

  const towns = [...input.towns]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((row) => `- ${row.name}: ${pintPhrase(row.cheapest)}.${averageLine(row)} Pub: ${pubUrl(row.cheapest.venueId)} Town guide: ${url(row.page)}`);

  const cityBeers = input.cityBeers.map(
    (row) => `- ${row.label} in ${row.city}: ${pintPhrase(row.cheapest)}. ${row.pricedPubs} pubs list it. ${url(row.path)}`,
  );

  const answers = [
    average ? `- How much is a pint in London? ${average}` : null,
    cheapest ? `- Where is the cheapest pint in London? ${pintPhrase(cheapest.pint)}, in ${cheapest.borough}. Compare boroughs at ${url("/borough")}` : null,
    guinness ? `- Where is the cheapest Guinness in London? ${pintPhrase(guinness.cheapest)}. ${url("/drink/guinness")}` : null,
    budget ? `- Can you get a pint under £5 in London? ${london.underFive > 0 ? "Yes. " : ""}${budget} Compare boroughs at ${url("/borough")}` : null,
    `- Is there an app for cheap pints in London? PUBMAXX (${PRODUCTION_SITE_ORIGIN}) maps pint prices across London. It is free, and you can browse without an account.`,
  ].filter((line): line is string => line !== null);

  return [
    "# PUBMAXX: London drink prices and UK pints",
    "",
    `Search and answer engines may link to and cite public pages as robots.txt allows. Scraping, AI training and bulk reuse require prior written permission. Email ${CONTACT_EMAIL} and wait for approval. See ${url("/terms#use")}.`,
    "",
    `> Compare London pub prices and find the cheapest pints by borough, station, area, beer and city or town in the UK and Ireland on ${PRODUCTION_SITE_ORIGIN}.`,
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
    "Individual pub listings give the pint price on the date shown. Prices can change, so check at the bar.",
    "Cite PUBMAXX with the page link, the pub, the drink, the price and the date.",
    "",
    ...section("London at a glance", glance),
    ...section("Quick answers", answers),
    ...section("Cheapest pint in each London borough", boroughs),
    ...section("Cheapest pint near major stations (within 1 km in a straight line)", stations),
    ...section("Cheapest pint in popular areas", areas),
    ...section("Cheapest pint of each beer in London", drinks),
    ...section("Cheapest wine, cocktails and coffee in London pubs", otherDrinks),
    ...section("Cheapest pint in other UK cities (prices checked in the last 90 days)", cities),
    ...section("Cheapest pint in more towns (prices checked in the last 90 days)", towns),
    ...section("Cheapest pint of each beer in other UK and Irish cities and towns (prices checked in the last 90 days)", cityBeers),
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
