import "server-only";

// Ticketmaster Discovery for every city the map covers, for the What's-On cron.
//
// The request-time lane (lib/events/ticketmaster.ts) asks for one page of one
// city inside an 8s budget. The cron can afford more: it asks every city in
// lib/cityBounds.mjs, pages each answer, and keeps a row only when its point
// sits inside the box of the city it was asked for.
//
// QUOTA. Discovery allows 5 requests a second and 5,000 a day, and a query
// may not page past its 1,000th result. One run asks at most
// cities x MAX_PAGES_PER_CITY = 60 pages, one at a time, 250 ms apart, so two
// runs a day spend at most 120 calls.

import { CITY_BOUNDS, cityForPoint } from "@/lib/cityBounds.mjs";
import { cityGeo, normaliseTicketmasterEvents } from "@/lib/whatson/eventNormalise.mjs";
import type { WhatsOnRow } from "@/lib/whatsOn";

const ENV_VAR = "TICKETMASTER_API_KEY";
export const TICKETMASTER_UK_PAGE_SIZE = 200;
/** Discovery refuses size x page past 1,000. */
export const TICKETMASTER_UK_MAX_PAGES_PER_CITY = 5;
const REQUEST_GAP_MS = 250;
const REQUEST_TIMEOUT_MS = 10_000;

export const TICKETMASTER_UK_CITIES = Object.keys(CITY_BOUNDS);

export type TicketmasterUkNetwork = {
  fetchImpl?: typeof fetch;
  pause?: (ms: number) => Promise<void>;
};

type DiscoveryPage = { page?: { totalPages?: unknown } };

function readKey(): string | undefined {
  const value = process.env[ENV_VAR];
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function toTmInstant(ms: number): string {
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
}

function pageUrl(
  key: string,
  city: string,
  window: { startMs: number; endMs: number },
  page: number,
): URL {
  const geo = cityGeo(city);
  const url = new URL("https://app.ticketmaster.com/discovery/v2/events.json");
  url.search = new URLSearchParams({
    apikey: key,
    countryCode: "GB",
    latlong: `${geo.lat},${geo.lng}`,
    radius: String(geo.radiusMiles),
    unit: "miles",
    startDateTime: toTmInstant(window.startMs),
    endDateTime: toTmInstant(window.endMs),
    size: String(TICKETMASTER_UK_PAGE_SIZE),
    page: String(page),
    sort: "date,asc",
  }).toString();
  return url;
}

function totalPages(payload: DiscoveryPage): number {
  const total = Number(payload.page?.totalPages);
  return Number.isInteger(total) && total > 0 ? total : 1;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Every listing in each city's box for the window. A failed page throws, so a
 * part read never replaces the stored rows.
 */
export async function fetchTicketmasterUkRows(
  ctx: { now: number; window: { startMs: number; endMs: number } },
  network: TicketmasterUkNetwork = {},
): Promise<WhatsOnRow[]> {
  const key = readKey();
  if (!key) return [];
  const fetchImpl = network.fetchImpl ?? fetch;
  const pause = network.pause ?? sleep;
  const observedAt = new Date(ctx.now).toISOString();
  const byId = new Map<string, WhatsOnRow>();
  let first = true;

  for (const city of TICKETMASTER_UK_CITIES) {
    for (let page = 0; page < TICKETMASTER_UK_MAX_PAGES_PER_CITY; page += 1) {
      if (!first) await pause(REQUEST_GAP_MS);
      first = false;
      const res = await fetchImpl(pageUrl(key, city, ctx.window, page), {
        headers: { accept: "application/json", "user-agent": "PUBMAXX-whats-on/1" },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (!res.ok) {
        await res.arrayBuffer();
        throw new Error(`Ticketmaster Discovery API returned ${res.status} for ${city}`);
      }
      const payload = (await res.json()) as DiscoveryPage;
      const { rows } = normaliseTicketmasterEvents(payload, { observedAt });
      for (const row of rows as WhatsOnRow[]) {
        if (typeof row.lat !== "number" || typeof row.lng !== "number") continue;
        if (cityForPoint(row.lat, row.lng) !== city) continue;
        byId.set(row.id, row);
      }
      if (page + 1 >= totalPages(payload)) break;
    }
  }
  return [...byId.values()];
}

/** The refresh-lane provider. Configured when the key is set. */
export function createTicketmasterUkRefreshProvider(network: TicketmasterUkNetwork = {}) {
  return {
    name: "ticketmaster",
    isConfigured: () => readKey() !== undefined,
    fetchRefresh: (ctx: { now: number; window: { startMs: number; endMs: number } }) =>
      fetchTicketmasterUkRows(ctx, network),
  };
}
