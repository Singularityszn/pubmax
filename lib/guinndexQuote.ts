// Guinndex's quoting policy (lib/harvest/sourceRegistry.ts, `guinndex-uk`)
// is the one price exception to source-free display: a Guinndex price shows
// the day Guinndex recorded it, that it may have changed since, and a link to
// that pub's own guinndex.co.uk page.

import { formatObservedDate } from "@/lib/dataFreshnessFormat";
import type { VenuePriceLane } from "@/lib/venuePriceLane";

const GUINNDEX_HOSTS = new Set(["guinndex.co.uk", "www.guinndex.co.uk"]);

export type GuinndexQuote = { recordedOn: string; href: string };

function guinndexUrl(sourceUrl: unknown): URL | null {
  if (typeof sourceUrl !== "string") return null;
  try {
    const url = new URL(sourceUrl);
    return url.protocol === "https:" && GUINNDEX_HOSTS.has(url.hostname) ? url : null;
  } catch {
    return null;
  }
}

export function isGuinndexHref(sourceUrl: unknown): boolean {
  return guinndexUrl(sourceUrl) !== null;
}

export function guinndexQuote(
  sourceUrl: string | null | undefined,
  observedOn: string | number | null | undefined,
): GuinndexQuote | null {
  const url = guinndexUrl(sourceUrl);
  if (!url || observedOn === null || observedOn === undefined || observedOn === "") return null;
  const day =
    typeof observedOn === "number"
      ? observedOn
      : Date.parse(observedOn.length === 10 ? `${observedOn}T00:00:00.000Z` : observedOn);
  if (!Number.isFinite(day)) return null;
  return { recordedOn: formatObservedDate(new Date(day)), href: url.href };
}

export function guinndexQuoteLine(quote: GuinndexQuote): string {
  return `Guinndex recorded this price on ${quote.recordedOn}. It may have changed since.`;
}

export function venuePriceLaneGuinndexQuote(lane: VenuePriceLane | null): GuinndexQuote | null {
  switch (lane?.lane) {
    case "sourced":
      return guinndexQuote(lane.sourcedPrice.sourceUrl, lane.sourcedPrice.observedAt);
    case "listed":
      return guinndexQuote(lane.listed.sourceUrl, lane.listed.observedAt);
    case "baseline":
      return guinndexQuote(lane.publisher?.url, lane.observedOn);
    default:
      return null;
  }
}
