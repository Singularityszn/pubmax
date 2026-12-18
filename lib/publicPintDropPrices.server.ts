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

export async function publicPricedDropsByVenue(venueIds: readonly string[] | "all"): Promise<Map<string, PintDropDTO[]>> {
  const byVenue = new Map<string, PintDropDTO[]>();
  if (venueIds.length === 0) return byVenue;
  const aliases = await loadVenueAliasResolver();
  const storedIds = venueIds === "all" ? null : [...new Set(venueIds.flatMap((id) => aliases.storedIds(id)))];
  const read = selectStore(
    async (ids: readonly string[] | null) => ids ? ids.flatMap(listVisiblePintDrops) : listAllStoredPintDrops(),
    readDurablePrices,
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
