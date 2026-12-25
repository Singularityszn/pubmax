import type { FaqItem } from "@/lib/pintFacts";
import { buildLeagueTable, formatPintIndexDate, indexSummary, type LeagueRow, type PintIndexSnapshot } from "@/lib/pintIndex";
import { londonMonthOf, pintIndexMonthLabel } from "@/lib/pintIndexArchive";
import { formatPrice } from "@/lib/venues";
import { formatZoneGbp, type ZonePintIndex } from "@/lib/zones";

export const PINT_INDEX_QUESTION = "How much is a pint in London?";

function pubs(count: number): string {
  return `${count.toLocaleString("en-GB")} ${count === 1 ? "pub" : "pubs"}`;
}

/** The words that answer the page's question. Null while the index has no average. */
export function pintIndexAnswer(snapshot: PintIndexSnapshot, zoneIndex: ZonePintIndex | null) {
  const rows = buildLeagueTable(snapshot);
  const { averageGbp, pubCount, cheapestBorough: low, dearestBorough: high } = indexSummary(rows);
  if (averageGbp === null) return null;

  const average = `A pint in London costs ${formatPrice(averageGbp)} on average, across ${pubs(pubCount)} in our ${formatPintIndexDate(snapshot.generatedAt)} index.`;
  const holders = (row: LeagueRow) => rows.filter((other) => formatPrice(other.averageGbp) === formatPrice(row.averageGbp)).length;
  // A tie at either end has no single cheapest or dearest borough to name.
  const spread = low && high && low !== high && holders(low) === 1 && holders(high) === 1 ? { low, high } : null;
  const boroughs = spread
    ? `By borough average, ${spread.low.name} is cheapest at ${formatPrice(spread.low.averageGbp)} and ${spread.high.name} dearest at ${formatPrice(spread.high.averageGbp)}.`
    : null;

  const faq: FaqItem[] = [{ question: PINT_INDEX_QUESTION, answer: average }];
  if (spread) {
    faq.push(
      {
        question: "Which London borough has the cheapest average pint?",
        answer: `${spread.low.name}. A pint there costs ${formatPrice(spread.low.averageGbp)} on average, across ${pubs(spread.low.pubCount)}.`,
      },
      {
        question: "Which London borough has the dearest average pint?",
        answer: `${spread.high.name}. A pint there costs ${formatPrice(spread.high.averageGbp)} on average, across ${pubs(spread.high.pubCount)}.`,
      },
    );
  }
  const zoneOne = zoneIndex?.rows.find((row) => row.zone === 1);
  if (zoneOne && zoneOne.medianGbp !== null) {
    faq.push({
      question: "How much is a pint in Zone 1?",
      answer: `The median cheapest pint in Zone 1 is ${formatZoneGbp(zoneOne.medianGbp)}, across ${pubs(zoneOne.pricedCount)}. Each pub takes its nearest station's fare zone.`,
    });
  }

  return {
    title: `${PINT_INDEX_QUESTION} ${formatPrice(averageGbp)}, ${pintIndexMonthLabel(londonMonthOf(new Date(snapshot.generatedAt)))}`,
    text: boroughs ? `${average} ${boroughs}` : average,
    faq,
  };
}
