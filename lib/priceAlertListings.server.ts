import "server-only";

import { createHash } from "node:crypto";

import { comparablePint } from "@/lib/comparablePint.mjs";
import { listedBeerPintRow } from "@/lib/beerPintServing";
import { DAY_MS } from "@/lib/dayMs";
import { measureFromServingSize } from "@/lib/drinkMeasure";
import { matchesPriceAlert } from "@/lib/priceAlert";
import { priceStandingFor } from "@/lib/priceTier";
import { dispatchPriceAlert, type PriceAlertDelivery, type PriceAlertEvent, type PriceAlertRecipient } from "@/lib/priceAlertDispatch.server";
import { isAuthoritativeBundleRow, type UkPriceBundleRow } from "@/lib/ukPriceBundle";
import type { VenueRef } from "@/lib/venueIndex";

type Recipient = PriceAlertRecipient & { enabledAt: string };

export function listedPriceAlertId(row: UkPriceBundleRow): string {
  const identity = JSON.stringify([row.venueId, row.lane, row.sourceUrl, row.drinkLabel ?? "", row.servingSize, row.priceGbp, row.observedAt]);
  return `listed:${createHash("sha256").update(identity).digest("hex")}`;
}

// Pints read from an unrecorded serving joined alerts after the snapshots had
// skipped them. Their first sighting then is not news, so only later listings count.
const UNRECORDED_PINT_ALERTS_FROM = Date.parse("2026-12-14T00:00:00Z");

function alertPint(row: UkPriceBundleRow): boolean {
  return listedBeerPintRow(row)
    && (measureFromServingSize(row.servingSize) === "pint" || Date.parse(row.observedAt) >= UNRECORDED_PINT_ALERTS_FROM);
}

export function fingerprintedListedPriceRows(rows: readonly UkPriceBundleRow[]): UkPriceBundleRow[] {
  return rows.filter((row) => {
    const authoritativeBeer = row.category === "beer" && isAuthoritativeBundleRow(row);
    if (!authoritativeBeer || row.standing !== "listed" || row.lane === "estimate" || !row.sourceUrl || !alertPint(row)) return false;
    let source = row.publisher?.trim();
    if (!source) {
      try { source = new URL(row.sourceUrl ?? "").hostname.replace(/^www\./, ""); } catch { return false; }
    }
    return Number.isFinite(row.priceGbp) && row.priceGbp > 0 && Number.isFinite(Date.parse(row.observedAt));
  });
}

// An alert is news. A price never ages off the map, but an old listing found
// late is not worth an email.
const ALERT_LISTING_MAX_AGE_MS = 180 * DAY_MS;
const isRecentListing = (ageMs: number) => ageMs >= 0 && ageMs <= ALERT_LISTING_MAX_AGE_MS;

function eligibleListedPriceRows(rows: readonly UkPriceBundleRow[], now: number = Date.now()): UkPriceBundleRow[] {
  return fingerprintedListedPriceRows(rows).filter((row) =>
    isRecentListing(now - Date.parse(row.observedAt))
    && priceStandingFor({ listed: { priceGbp: row.priceGbp, sourceUrl: row.sourceUrl ?? "", observedAt: row.observedAt } }).standing === "listed"
    && comparablePint({ cheapestPrice: row.priceGbp, priceSource: row.publisher || row.sourceUrl, cheapestPint: row.drinkLabel, measure: "pint" }) !== null,
  );
}

export function listedPriceAlertEvents(rows: readonly UkPriceBundleRow[], venues: ReadonlyMap<string, VenueRef>, now: number = Date.now()): PriceAlertEvent[] {
  const events: PriceAlertEvent[] = [];
  for (const row of eligibleListedPriceRows(rows, now)) {
    const venue = venues.get(row.venueId);
    if (!venue || venue.retired) continue;
    let source = row.publisher?.trim();
    if (!source) {
      try { source = new URL(row.sourceUrl ?? "").hostname.replace(/^www\./, ""); } catch { continue; }
    }
    source = source.replace(/\s+/g, " ").slice(0, 80);
    events.push({
      id: listedPriceAlertId(row),
      venueId: row.venueId, venueName: venue.name, lat: venue.lat, lng: venue.lng,
      pricePence: Math.round(row.priceGbp * 100), observedAt: row.observedAt, sourceLabel: source,
      visibility: "public", status: "visible", measure: "pint",
    });
  }
  return events.sort((a, b) => Date.parse(b.observedAt) - Date.parse(a.observedAt));
}

export async function dispatchListedPriceAlerts(events: readonly PriceAlertEvent[], recipients: readonly Recipient[], delivery: PriceAlertDelivery, firstSeen: ReadonlyMap<string, string>, deadline: number = Infinity): Promise<boolean> {
  for (const recipient of recipients) {
    if (Date.now() >= deadline) return false;
    const enabledAt = Date.parse(recipient.enabledAt);
    if (!Number.isFinite(enabledAt)) continue;
    for (const event of events) {
      if (Date.now() >= deadline) return false;
      const recordedAt = firstSeen.get(event.id);
      if (!recordedAt || !(Date.parse(recordedAt) > enabledAt) || !matchesPriceAlert(recipient, event)) continue;
      if (await dispatchPriceAlert(event, { ...delivery, list: async () => [recipient] }, recordedAt)) break;
    }
  }
  return true;
}
