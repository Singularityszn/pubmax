import "server-only";

import { dropWithdrawnAuthors } from "@/lib/accountPublicAccess.server";
import { loadLondonHuntPintsOrNull } from "@/lib/cheapestHunt.server";
import { comparablePint } from "@/lib/comparablePint.mjs";
import { PINT_DROPS_TABLE } from "@/lib/pintDropTable";
import { listAllStoredPintDrops, visibilityOf } from "@/lib/pintDrops";
import { admin, selectStore } from "@/lib/storeBackend";
import {
  TONIGHT_GOING_WINDOW_MS,
  tonightGoing,
  type TonightGoing,
  type TonightGoingLog,
  type TonightGoingPubSource,
} from "@/lib/tonightGoing";
import { loadVenueAliasResolver } from "@/lib/venueAliases";
import { venueAreaLabel } from "@/lib/venueDisplay";
import { getPricedVenues } from "@/lib/venuePriceIndex";

/** A week of logs is far below this. Past it the read gives up rather than rank a partial week. */
const TONIGHT_GOING_LOG_READ_MAX = 5000;
const TONIGHT_GOING_LOG_PAGE = 1000;

/** The account behind a log: its per-pub authority key, else its handle for an older log that has none. */
function drinkerOf(authorityKey: string | null | undefined, handle: string): string {
  return authorityKey?.trim() || `handle:${handle.trim().toLowerCase()}`;
}

async function memoryLogs(since: number, now: number): Promise<TonightGoingLog[]> {
  const rows = listAllStoredPintDrops().filter((drop) => {
    const at = Date.parse(drop.createdAt);
    return drop.status === "visible" && visibilityOf(drop) === "public" && drop.provenance === "contributor"
      && drop.priceGbp !== null && at > since && at <= now;
  });
  return (await dropWithdrawnAuthors(rows, (drop) => drop.handle))
    .map((drop) => ({ venueId: drop.venueId, drinker: drinkerOf(drop.authorityKey, drop.handle) }));
}

type LogRow = { venue_id: string; handle: string; authority_key: string | null };

/** Every log of the week, page by page, or null when the read fails or cannot be complete. */
async function durableLogs(since: number, now: number): Promise<TonightGoingLog[] | null> {
  const rows: LogRow[] = [];
  for (let offset = 0; offset < TONIGHT_GOING_LOG_READ_MAX; offset += TONIGHT_GOING_LOG_PAGE) {
    const { data, count, error } = await admin().from(PINT_DROPS_TABLE)
      .select("venue_id,handle,authority_key", { count: "exact" })
      .eq("visibility", "public").eq("status", "visible").eq("provenance", "contributor")
      .not("price_gbp", "is", null)
      .gt("created_at", new Date(since).toISOString())
      .lte("created_at", new Date(now).toISOString())
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(offset, offset + TONIGHT_GOING_LOG_PAGE - 1);
    if (error || !data || count === null || count > TONIGHT_GOING_LOG_READ_MAX) return null;
    rows.push(...(data as LogRow[]));
    if (rows.length >= count) break;
    if (data.length < TONIGHT_GOING_LOG_PAGE) return null;
  }
  const kept = await dropWithdrawnAuthors(rows, (row) => row.handle);
  return kept.map((row) => ({ venueId: row.venue_id, drinker: drinkerOf(row.authority_key, row.handle) }));
}

/** London pubs with a listed pint, by id, as Tonight's rows print them. */
async function londonPubs(): Promise<Map<string, TonightGoingPubSource>> {
  const [pints, venues] = await Promise.all([loadLondonHuntPintsOrNull(), getPricedVenues()]);
  const byId = new Map(venues.map((venue) => [venue.id, venue]));
  const pubs = new Map<string, TonightGoingPubSource>();
  for (const pint of pints ?? []) {
    if (comparablePint({ cheapestPrice: pint.priceGbp, priceSource: pint.publisher.label }) === null) continue;
    const held = pubs.get(pint.venueId);
    if (held?.priceGbp != null && held.priceGbp <= pint.priceGbp) continue;
    const venue = byId.get(pint.venueId);
    pubs.set(pint.venueId, {
      name: pint.pubName,
      area: venueAreaLabel({ locality: venue?.locality, primaryBorough: venue?.primaryBorough || pint.placeName }),
      priceGbp: pint.priceGbp,
      mapHref: pint.mapHref,
    });
  }
  return pubs;
}

/** Busy and Quiet for London, or null when the logs are too thin or unreadable. */
export async function loadTonightGoing(now = Date.now()): Promise<TonightGoing> {
  try {
    const since = now - TONIGHT_GOING_WINDOW_MS;
    const [logs, pubs, aliases] = await Promise.all([
      selectStore<(since: number, now: number) => Promise<TonightGoingLog[] | null>>(memoryLogs, durableLogs)(since, now),
      londonPubs(),
      loadVenueAliasResolver(),
    ]);
    if (!logs) return null;
    return tonightGoing(logs.map((log) => ({ ...log, venueId: aliases.canonical(log.venueId) })), pubs);
  } catch {
    return null;
  }
}
