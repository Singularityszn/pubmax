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

/** A week of London logs is far below this. It bounds the read if that changes. */
const TONIGHT_GOING_LOG_READ_MAX = 5000;

async function memoryLogs(since: number, now: number): Promise<TonightGoingLog[]> {
  const rows = listAllStoredPintDrops().filter((drop) => {
    const at = Date.parse(drop.createdAt);
    return drop.status === "visible" && visibilityOf(drop) === "public" && drop.provenance === "contributor"
      && drop.priceGbp !== null && at > since && at <= now;
  });
  return (await dropWithdrawnAuthors(rows, (drop) => drop.handle)).map(({ venueId, handle }) => ({ venueId, handle }));
}

async function durableLogs(since: number, now: number): Promise<TonightGoingLog[] | null> {
  const { data, error } = await admin().from(PINT_DROPS_TABLE)
    .select("venue_id,handle")
    .eq("visibility", "public").eq("status", "visible").eq("provenance", "contributor")
    .not("price_gbp", "is", null)
    .gt("created_at", new Date(since).toISOString())
    .lte("created_at", new Date(now).toISOString())
    .order("created_at", { ascending: false })
    .limit(TONIGHT_GOING_LOG_READ_MAX);
  if (error || !data) return null;
  const rows = (data as Array<{ venue_id: unknown; handle: unknown }>)
    .filter((row): row is { venue_id: string; handle: string } => typeof row.venue_id === "string" && typeof row.handle === "string");
  return (await dropWithdrawnAuthors(rows, (row) => row.handle)).map((row) => ({ venueId: row.venue_id, handle: row.handle }));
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
