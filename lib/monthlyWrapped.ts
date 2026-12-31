import { measureIsPint, type DrinkMeasure } from "@/lib/drinkMeasure";
import { formatGbp } from "@/lib/formatGbp";
import { londonDayKey } from "@/lib/pintContributions";
import { latestPintIndexObservations } from "@/lib/pintIndex";
import { isPintIndexMonth, londonMonthOf, pintIndexMonthLabel, type ArchivedPintIndexSnapshot } from "@/lib/pintIndexArchive";
import { pintPriceAverages, readerSavings } from "@/lib/pintSavings";

export function lastWrappedMonth(now: Date): string {
  const start = new Date(`${londonMonthOf(now)}-01T12:00:00Z`);
  start.setUTCMonth(start.getUTCMonth() - 1);
  return start.toISOString().slice(0, 7);
}

export function isClosedWrappedMonth(month: string, now: Date): boolean {
  return isPintIndexMonth(month) && month >= "2000-01" && month <= lastWrappedMonth(now);
}

export type WrappedDrop = {
  venueId: string; createdAt: string; drink: string; priceGbp: number | null; measure?: DrinkMeasure;
};

export function wrappedBenchmark(month: string, edition: ArchivedPintIndexSnapshot | null) {
  if (edition?.status !== "published" || edition.archive.month !== month) return null;
  const rows = edition.observations.filter((row) => londonDayKey(row.observedAt).slice(0, 7) === month);
  const prices = latestPintIndexObservations(rows).map((row) => row.pricePence / 100);
  const averages = pintPriceAverages(prices);
  if (!averages) return null;
  return { month, averages, publishedDay: londonDayKey(edition.archive.publishedAt), revision: edition.archive.revision };
}

function mostLoggedDrink(drops: readonly WrappedDrop[]): string | null {
  const counts = new Map<string, { name: string; count: number }>();
  for (const drop of drops) {
    const name = drop.drink.trim().replace(/\s+/g, " ");
    if (!name) continue;
    const key = name.toLocaleLowerCase("en-GB");
    const held = counts.get(key);
    if (held) held.count++;
    else counts.set(key, { name, count: 1 });
  }
  const [first, second] = [...counts.values()].sort((a, b) => b.count - a.count);
  return first && first.count !== second?.count ? first.name : null;
}

type Inputs = {
  month: string;
  visits: readonly { venueId: string; visitedOn: string }[];
  checkIns: readonly { venueId: string; checkedAt: string }[];
  drops: readonly WrappedDrop[];
  companyDays: readonly string[];
  benchmark: ReturnType<typeof wrappedBenchmark>;
  canonical(id: string): string;
  isLondonPub(id: string): boolean;
};

export function monthlyWrapped({ month, visits, checkIns, drops, companyDays, benchmark, canonical, isLondonPub }: Inputs) {
  const diary = visits.filter((row) => row.visitedOn.slice(0, 7) === month);
  const days = new Set(diary.map((row) => row.visitedOn));
  const nearby = checkIns.filter((row) => londonDayKey(row.checkedAt).slice(0, 7) === month);
  const pubs = new Set([...diary, ...nearby].map((row) => canonical(row.venueId)).filter(Boolean)).size;
  const priced = drops.filter((drop): drop is WrappedDrop & { priceGbp: number } =>
    londonDayKey(drop.createdAt).slice(0, 7) === month &&
    typeof drop.priceGbp === "number" && Number.isFinite(drop.priceGbp) && drop.priceGbp > 0,
  );
  const comparable = benchmark?.month === month ? benchmark : null;
  const result = comparable && readerSavings(
    priced.filter((drop) => measureIsPint(drop.measure) && isLondonPub(canonical(drop.venueId))),
    comparable.averages,
  );
  const savings = result && comparable && result.pints > 0 && result.savedGbp > 0 ? {
    amountGbp: result.savedGbp, pints: result.pints, averageGbp: comparable.averages.averageGbp,
    sampleSize: comparable.averages.sampleSize, publishedDay: comparable.publishedDay, revision: comparable.revision,
  } : null;
  return { month, pubs, topDrink: mostLoggedDrink(priced), savings, crewDays: [...new Set(companyDays)].filter((day) => days.has(day)).sort().reverse() };
}

export type MonthlyWrapped = ReturnType<typeof monthlyWrapped>;

export function wrappedLines(wrap: MonthlyWrapped, crewDay: string) {
  const lines: { label: string; value: string }[] = [];
  if (wrap.pubs) lines.push({ label: "Pubs visited", value: String(wrap.pubs) });
  if (wrap.topDrink) lines.push({ label: "Most logged drink", value: wrap.topDrink });
  if (wrap.savings) lines.push({ label: "Below the London average", value: formatGbp(wrap.savings.amountGbp) });
  if (wrap.crewDays.includes(crewDay)) {
    const date = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", timeZone: "UTC" });
    lines.push({ label: "Best night with friends", value: date.format(new Date(`${crewDay}T12:00:00Z`)) });
  }
  return lines;
}

export function wrappedSavingsSource(wrap: MonthlyWrapped): string | null {
  const saving = wrap.savings;
  if (!saving) return null;
  return `${saving.pints} logged ${saving.pints === 1 ? "pint" : "pints"} below the ${formatGbp(saving.averageGbp)} average at ${saving.sampleSize} pubs. London Pint Index, ${pintIndexMonthLabel(wrap.month)}, rev ${saving.revision}, published ${saving.publishedDay}.`;
}
