import "server-only";

import { dropWithdrawnAuthors } from "@/lib/accountPublicAccess.server";
import { everyIdPage, KEYSET_PAGE } from "@/lib/keysetPages";
import { PINT_DROPS_TABLE } from "@/lib/pintDropTable";
import { isPubliclyReadableDrop, listAllStoredPintDrops, listVisiblePintDrops } from "@/lib/pintDrops";
import { pintDropFromRow, toDTO, type PintDropDTO } from "@/lib/pintDropsStore";
import { admin, selectStore } from "@/lib/storeBackend";
import { loadVenueAliasResolver } from "@/lib/venueAliases";

async function readDurablePrices(ids: readonly string[] | null) {
  const rows = await everyIdPage((cursor) => {
    let query = admin().from(PINT_DROPS_TABLE).select("*")
      .eq("status", "visible")
      .in("visibility", ["public", "anonymous"])
      .not("price_gbp", "is", null)
      .order("id", { ascending: true })
      .limit(KEYSET_PAGE);
    if (ids) query = query.in("venue_id", ids);
    return cursor === null ? query : query.gt("id", cursor);
  });
  return rows.map(pintDropFromRow);
}

const HELD_PRICES_MS = 60_000;
let heldPrices: { at: number; rows: ReturnType<typeof readDurablePrices> } | null = null;

/** One read of every logged price serves all venues for a minute, as `readCommunityPriceCategoryIndex` does. A failed read is not held. */
function readHeldPrices() {
  if (heldPrices && Date.now() - heldPrices.at < HELD_PRICES_MS) return heldPrices.rows;
  const held = { at: Date.now(), rows: readDurablePrices(null) };
  heldPrices = held;
  held.rows.catch(() => {
    if (heldPrices === held) heldPrices = null;
  });
  return held.rows;
}

async function heldVenuePrices(ids: readonly string[] | null) {
  const rows = await readHeldPrices();
  return ids ? rows.filter((drop) => ids.includes(drop.venueId)) : rows;
}

type VenueIds = readonly string[] | "all";

/** The prices as they stand now. */
export function publicPricedDropsByVenue(venueIds: VenueIds) {
  return pricedDropsByVenue(venueIds, readDurablePrices);
}

/** The prices as they stood up to a minute ago. */
export function heldPricedDropsByVenue(venueIds: readonly string[]) {
  return pricedDropsByVenue(venueIds, heldVenuePrices);
}

async function pricedDropsByVenue(venueIds: VenueIds, readDurable: typeof readDurablePrices): Promise<Map<string, PintDropDTO[]>> {
  const byVenue = new Map<string, PintDropDTO[]>();
  if (venueIds.length === 0) return byVenue;
  const aliases = await loadVenueAliasResolver();
  const storedIds = venueIds === "all" ? null : [...new Set(venueIds.flatMap((id) => aliases.storedIds(id)))];
  const read = selectStore(
    async (ids: readonly string[] | null) => ids ? ids.flatMap(listVisiblePintDrops) : listAllStoredPintDrops(),
    readDurable,
  );
  const drops = await read(storedIds);
  const publicPrices = drops.filter((drop) =>
    drop.priceGbp !== null && isPubliclyReadableDrop(drop) && drop.provenance !== "demo",
  );
  for (const drop of await dropWithdrawnAuthors(publicPrices, (drop) => drop.handle)) {
    const venueId = aliases.canonical(drop.venueId);
    const group = byVenue.get(venueId) ?? [];
    group.push(toDTO(drop));
    byVenue.set(venueId, group);
  }
  return byVenue;
}
