import "server-only";

import { dropWithdrawnAuthors } from "@/lib/accountPublicAccess.server";
import { heldLoggedPrices } from "@/lib/heldLoggedPrices";
import { everyIdPage, KEYSET_PAGE } from "@/lib/keysetPages";
import { oneKeyPerAccount } from "@/lib/oneKeyPerAccount.server";
import { PINT_DROPS_TABLE } from "@/lib/pintDropTable";
import { isPubliclyReadableDrop, listAllStoredPintDrops, listVisiblePintDrops } from "@/lib/pintDrops";
import { pintDropFromRow, toDTO, type PintDropDTO } from "@/lib/pintDropsStore";
import { admin, selectStore } from "@/lib/storeBackend";
import { requireVenueAliasResolver } from "@/lib/venueAliases";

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

/** One read of every logged price serves all venues, as `readCommunityPriceCategoryIndex` does. */
async function heldVenuePrices(ids: readonly string[] | null) {
  const rows = await heldLoggedPrices(() => readDurablePrices(null));
  return ids ? rows.filter((drop) => ids.includes(drop.venueId)) : rows;
}

type VenueIds = readonly string[] | "all";

/** The prices as they stand now. */
export function publicPricedDropsByVenue(venueIds: VenueIds) {
  return pricedDropsByVenue(venueIds, readDurablePrices);
}

/** The prices as they stood up to a minute ago. A write on this server shows at once. */
export function heldPricedDropsByVenue(venueIds: VenueIds) {
  return pricedDropsByVenue(venueIds, heldVenuePrices);
}

async function pricedDropsByVenue(venueIds: VenueIds, readDurable: typeof readDurablePrices): Promise<Map<string, PintDropDTO[]>> {
  const byVenue = new Map<string, PintDropDTO[]>();
  if (venueIds.length === 0) return byVenue;
  const aliases = await requireVenueAliasResolver();
  const storedIds = venueIds === "all" ? null : [...new Set(venueIds.flatMap((id) => aliases.storedIds(id)))];
  const read = selectStore(
    async (ids: readonly string[] | null) => ids ? ids.flatMap(listVisiblePintDrops) : listAllStoredPintDrops(),
    readDurable,
  );
  const drops = await read(storedIds);
  const publicPrices = drops.filter((drop) =>
    drop.priceGbp !== null && isPubliclyReadableDrop(drop) && drop.provenance !== "demo",
  );
  for (const drop of await oneKeyPerAccount(await dropWithdrawnAuthors(publicPrices, (drop) => drop.handle))) {
    const venueId = aliases.canonical(drop.venueId);
    const group = byVenue.get(venueId) ?? [];
    group.push(toDTO(drop));
    byVenue.set(venueId, group);
  }
  return byVenue;
}
