// The records behind the Year in Pints story (components/year/YearStory.tsx).
//
// A VISIT is a Diary entry or a crawl stop the person marked visited. A DRINK
// is one of the person's own priced Pint Drops that names the drink. Nothing
// else is evidence: a listed price, a saved pub, a planned stop and a skipped
// stop never reach this module. A Pint Drop proves a log and not a visit, so
// it never adds to the pubs or the days. These are counts of records, never of
// alcohol, and nothing in the product branches on them.
//
// Pure leaf: no I/O and no clock.

import { londonDayKey } from "@/lib/pintContributions";
import { crawlDay, type PalYearCrawl } from "@/lib/palYear";

export type YearVisit = {
  day: string;
  venueId: string;
  /** Null when only a crawl recorded the stop: the caller looks the name up. */
  name: string | null;
  /** The usual order the person wrote in their Diary for this pub. */
  usual: string;
};
export type YearDrink = { day: string; venueId: string; venueName: string | null; drink: string };
export type YearMonth = { month: number; visits: number; drinks: number; kept: number; pubIds: string[] };
export type YearDay = { day: string; visits: YearVisit[]; drinks: YearDrink[] };

type DiaryRow = { venueId: string; venueName: string; visitedOn: string; usualDrink?: string };
type DropRow = { venueId: string; venueName?: string | null; createdAt: string; drink: string; priceGbp: number | null };

export type YearRecords = {
  year: number;
  /** The London day the year is read on. Nothing after it counts. */
  today: string;
  diary: readonly DiaryRow[];
  crawls: readonly PalYearCrawl[];
  nightsKeptDays: readonly string[];
  drops: readonly DropRow[];
};

export type YearJourney = {
  year: number;
  /** The last month the year holds so far, 1 to 12. */
  through: number;
  pubs: number;
  days: number;
  drinks: number;
  topPubs: { venueId: string; visits: number }[];
  topDrinks: { name: string; count: number }[];
  /** The most logged drink, only when one leads and was logged more than once. */
  leadDrink: string | null;
  months: YearMonth[];
  /** Newest first. */
  timeline: YearDay[];
};

const TOP = 3;
const TOP_DRINKS = 5;

function tidy(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

function tally<T>(rows: readonly T[], key: (row: T) => string): [string, number][] {
  const counts = new Map<string, number>();
  for (const row of rows) counts.set(key(row), (counts.get(key(row)) ?? 0) + 1);
  // The sort is stable, so equal counts keep the newest record first.
  return [...counts].sort((a, b) => b[1] - a[1]);
}

/** One visit per pub per day, however many records hold it. A Diary entry names the pub, so it leads. */
function yearVisits({ diary, crawls }: YearRecords, counts: (day: string) => boolean): YearVisit[] {
  const visits = new Map<string, YearVisit>();
  for (const row of diary) {
    if (!counts(row.visitedOn)) continue;
    visits.set(`${row.visitedOn}:${row.venueId}`, {
      day: row.visitedOn, venueId: row.venueId, name: tidy(row.venueName) || null, usual: tidy(row.usualDrink ?? ""),
    });
  }
  for (const crawl of crawls) {
    const day = crawlDay(crawl);
    if (!day || !counts(day)) continue;
    for (const venueId of crawl.visited) {
      const key = `${day}:${venueId}`;
      if (crawl.stopIds.includes(venueId) && !visits.has(key)) visits.set(key, { day, venueId, name: null, usual: "" });
    }
  }
  return [...visits.values()].sort((a, b) => b.day.localeCompare(a.day));
}

export function yearJourney(records: YearRecords): YearJourney {
  const { year, today } = records;
  const counts = (day: string) => day.startsWith(`${year}-`) && day <= today;
  const visits = yearVisits(records, counts);
  const drinks = records.drops
    .map((drop): YearDrink & { priced: boolean } => ({
      day: londonDayKey(drop.createdAt), venueId: drop.venueId, venueName: tidy(drop.venueName ?? "") || null,
      drink: tidy(drop.drink), priced: typeof drop.priceGbp === "number" && drop.priceGbp > 0,
    }))
    .filter((drop) => drop.priced && drop.drink && counts(drop.day))
    .map(({ day, venueId, venueName, drink }) => ({ day, venueId, venueName, drink }))
    .sort((a, b) => b.day.localeCompare(a.day));
  const kept = new Set(records.nightsKeptDays.filter(counts));

  const spelling = new Map<string, string>();
  const drinkKey = (row: YearDrink) => row.drink.toLocaleLowerCase("en-GB");
  for (const row of drinks) if (!spelling.has(drinkKey(row))) spelling.set(drinkKey(row), row.drink);
  const ranked = tally(drinks, drinkKey).map(([key, count]) => ({ name: spelling.get(key) ?? key, count }));
  const [first, second] = ranked;

  const through = today.startsWith(`${year}-`) ? Number(today.slice(5, 7)) : 12;
  const months = Array.from({ length: 12 }, (_, index): YearMonth => {
    const prefix = `${year}-${String(index + 1).padStart(2, "0")}-`;
    const mine = visits.filter((visit) => visit.day.startsWith(prefix));
    return {
      month: index + 1,
      visits: mine.length,
      drinks: drinks.filter((drink) => drink.day.startsWith(prefix)).length,
      kept: [...kept].filter((day) => day.startsWith(prefix)).length,
      pubIds: [...new Set(mine.map((visit) => visit.venueId))],
    };
  });

  const timeline = [...new Set([...visits, ...drinks].map((row) => row.day))].sort().reverse().map((day) => ({
    day,
    visits: visits.filter((visit) => visit.day === day),
    drinks: drinks.filter((drink) => drink.day === day),
  }));

  return {
    year,
    through,
    pubs: new Set(visits.map((visit) => visit.venueId)).size,
    days: new Set(visits.map((visit) => visit.day)).size,
    drinks: drinks.length,
    topPubs: tally(visits, (visit) => visit.venueId).slice(0, TOP).map(([venueId, count]) => ({ venueId, visits: count })),
    topDrinks: ranked.slice(0, TOP_DRINKS),
    leadDrink: first && first.count > 1 && first.count !== second?.count ? first.name : null,
    months,
    timeline,
  };
}

export const YEAR_CHAPTERS = ["opening", "pubs", "drinks", "months", "timeline"] as const;
export type YearChapter = (typeof YEAR_CHAPTERS)[number];

/** The chapters this year can fill. A year with no visit and no logged drink has no story yet. */
export function yearChapters(journey: YearJourney): YearChapter[] {
  if (journey.timeline.length === 0) return [];
  return YEAR_CHAPTERS.filter((chapter) =>
    chapter === "pubs" ? journey.pubs > 0 : chapter === "drinks" ? journey.drinks > 0 : true,
  );
}

/** The pub names the records already hold. */
export function yearJourneyNames(journey: YearJourney): Record<string, string> {
  const names: Record<string, string> = {};
  for (const { visits, drinks } of journey.timeline) {
    for (const drink of drinks) if (drink.venueName) names[drink.venueId] ??= drink.venueName;
    for (const visit of visits) if (visit.name) names[visit.venueId] = visit.name;
  }
  return names;
}
