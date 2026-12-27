// What one Guinndex pub page states that PubMaxx may take: a Guinness price,
// the day it was recorded and a link to the page. Nothing else.
//
// The registry row `guinndex-uk` (lib/harvest/sourceRegistry.ts) is the
// permission and names the exception. This module is the reading rule: a
// dated record on the page dates the price. When the page dates none (a
// chain-API or phoned price), the day we read the page dates it, because the
// page listed that price on that day (captain, 5 Dec 2026). `updated_at` is
// when Guinndex last touched the record, not when anybody saw the price, so it
// never dates a price.

import { CATEGORY_PRICE_BANDS } from "@/lib/harvest/ukPriceCrawl";

export const GUINNDEX_SOURCE_ID = "guinndex-uk";
export const GUINNDEX_PUBLISHER = "Guinndex";
export const GUINNDEX_DRINK_LABEL = "Guinness";
export const GUINNDEX_SERVING = "Pint";

/** Why a priced Guinndex pub yields no row. */
export const GUINNDEX_SKIP_REASONS = [
  "no-price",
  "placeholder",
  "not-gbp",
  "implausible-price",
  "closed",
  "undated",
  "newer-record-disagrees",
  "flagged",
] as const;
type GuinndexSkipReason = (typeof GUINNDEX_SKIP_REASONS)[number];

type GuinndexObservation = {
  slug: string;
  priceGbp: number;
  /** ISO timestamp of the newest dated record that states this price, or our cache read_at for a page with no dated record. */
  observedAt: string;
  /** True when no record on the page dates the price, so `observedAt` is our cache read_at. */
  readDated?: true;
  /** Guinndex's own word for how it got the price, kept for the run report. */
  priceSource: string | null;
};

type DatedPrice = { cents: number; at: string; flagged: boolean };

type PagePint = {
  venueId: string;
  sourceUrl: string;
  drinkLabel: string;
  servingSize: string;
  observedAt: string;
  priceGbp: number;
  priceSource: string | null;
  dateBasis?: string;
};
type PageRead = PagePint & { readAt: string };
type PagePack<T> = { sourceId: string; readAt: string; rows: readonly T[] };

function laterReport(held: PagePint, report: PageRead, after: number, until: number): boolean {
  if (held.venueId !== report.venueId || held.sourceUrl !== report.sourceUrl ||
      !/^https:\/\/guinndex\.co\.uk\/pub\/[a-z0-9]+(?:-[a-z0-9]+)*$/.test(report.sourceUrl)) return false;
  if (report.priceSource !== "crowdsourced" || report.dateBasis !== undefined ||
      report.drinkLabel !== GUINNDEX_DRINK_LABEL || report.drinkLabel !== held.drinkLabel ||
      report.servingSize !== GUINNDEX_SERVING || report.servingSize !== held.servingSize) return false;
  const band = CATEGORY_PRICE_BANDS.beer ?? { minGbp: 2, maxGbp: 12 };
  const price = report.priceGbp;
  if (!Number.isFinite(price) || price < band.minGbp || price > band.maxGbp || Number(price.toFixed(2)) !== price) return false;
  const read = Date.parse(report.readAt);
  return read > after && isoOrNull(report.readAt, until) === report.readAt &&
    isoOrNull(report.observedAt, read) === report.observedAt && Date.parse(report.observedAt) > Date.parse(held.observedAt);
}

/** A dated report can update its own page. Never move a price, date other
 * venues by this read, or carry over the earlier read-only date marker. */
export function guinndexFacts<T extends PagePint>(full: PagePack<T>, revisit: PagePack<PageRead>) {
  const reports = new Map<string, PageRead | null>();
  const after = Date.parse(full.readAt);
  const until = Date.parse(revisit.readAt);
  if (full.sourceId === GUINNDEX_SOURCE_ID && revisit.sourceId === full.sourceId && until > after) {
    for (const item of revisit.rows) {
      reports.set(item.sourceUrl, reports.has(item.sourceUrl) ? null : item);
    }
  }
  return full.rows.map((held) => {
    const report = reports.get(held.sourceUrl);
    if (!report || !laterReport(held, report, after, until)) return { fact: held, pack: full };
    const { priceGbp, priceSource, observedAt, readAt } = report;
    const fact = { ...held, priceGbp, priceSource, observedAt };
    delete fact.dateBasis;
    return { fact, pack: { sourceId: full.sourceId, readAt } };
  });
}

function isoOrNull(value: unknown, now: number): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const ms = Date.parse(value);
  if (!Number.isFinite(ms) || ms > now) return null;
  return new Date(ms).toISOString();
}

function isGuinness(row: Record<string, unknown>): boolean {
  return typeof row.drink_brand === "string" && /^guinness$/i.test(row.drink_brand.trim());
}

function datedPrices(detail: Record<string, unknown>, pub: Record<string, unknown>, now: number): DatedPrice[] {
  const dated: DatedPrice[] = [];
  for (const row of Array.isArray(detail.drink_prices) ? detail.drink_prices : []) {
    if (!row || typeof row !== "object" || !isGuinness(row)) continue;
    const at = isoOrNull(row.created_at, now);
    if (at && Number.isInteger(row.price_cents)) dated.push({ cents: row.price_cents, at, flagged: false });
  }
  for (const row of Array.isArray(detail.price_history) ? detail.price_history : []) {
    if (!row || typeof row !== "object") continue;
    const at = isoOrNull(row.created_at, now);
    if (!at || !Number.isInteger(row.new_price_cents)) continue;
    const flagged = typeof row.flag_reason === "string" && row.flag_reason.trim().length > 0;
    dated.push({ cents: row.new_price_cents, at, flagged });
  }
  if (pub.price_source === "ai_call" && Number.isInteger(pub.guinness_price_cents)) {
    const at = isoOrNull(pub.call_completed_at, now);
    if (at) dated.push({ cents: pub.guinness_price_cents as number, at, flagged: false });
  }
  return dated.sort((a, b) => b.at.localeCompare(a.at));
}

/**
 * The observation one `/api/pub/{slug}` answer supports, or the reason it
 * supports none.
 *
 * A dated record on the same page that states the same figure dates the
 * headline price, unless the newest dated record states a different one.
 * With no dated record, `read_at` (the day the cache read the page) dates it.
 * Placeholder prices are excluded because a dated seed entry is not a price
 * observation.
 */
export function readGuinndexObservation(
  detail: unknown,
  now: number = Date.now(),
): { ok: true; observation: GuinndexObservation } | { ok: false; reason: GuinndexSkipReason } {
  const body = detail && typeof detail === "object" ? (detail as Record<string, unknown>) : {};
  const pub = body.pub && typeof body.pub === "object" ? (body.pub as Record<string, unknown>) : null;
  const cents = pub?.guinness_price_cents;
  if (!pub || typeof pub.slug !== "string" || !Number.isInteger(cents) || (cents as number) <= 0) {
    return { ok: false, reason: "no-price" };
  }
  if (pub.price_source === "placeholder") return { ok: false, reason: "placeholder" };
  if (pub.currency !== undefined && pub.currency !== null && pub.currency !== "GBP") {
    return { ok: false, reason: "not-gbp" };
  }
  const priceGbp = (cents as number) / 100;
  const band = CATEGORY_PRICE_BANDS.beer ?? { minGbp: 2, maxGbp: 12 };
  if (priceGbp < band.minGbp || priceGbp > band.maxGbp) return { ok: false, reason: "implausible-price" };
  if (typeof pub.business_status === "string" && /^CLOSED/.test(pub.business_status)) {
    return { ok: false, reason: "closed" };
  }
  const dated = datedPrices(body, pub, now);
  const newest = dated[0];
  if (!newest) {
    const readAt = isoOrNull(body.read_at, now);
    if (!readAt) return { ok: false, reason: "undated" };
    return {
      ok: true,
      observation: {
        slug: pub.slug,
        priceGbp,
        observedAt: readAt,
        priceSource: typeof pub.price_source === "string" ? pub.price_source : null,
        readDated: true,
      },
    };
  }
  if (newest.cents !== cents) return { ok: false, reason: "newer-record-disagrees" };
  // Guinndex flags a submission it doubts, and a doubted figure is not ours to state.
  if (dated.some((row) => row.cents === cents && row.flagged)) return { ok: false, reason: "flagged" };
  return {
    ok: true,
    observation: {
      slug: pub.slug,
      priceGbp,
      observedAt: newest.at,
      priceSource: typeof pub.price_source === "string" ? pub.price_source : null,
    },
  };
}
