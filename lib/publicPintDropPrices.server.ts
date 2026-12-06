import "server-only";

import { dropWithdrawnAuthors } from "@/lib/accountPublicAccess.server";
import { everyIdPage, KEYSET_PAGE } from "@/lib/keysetPages";
import { PINT_DROPS_TABLE } from "@/lib/pintDropTable";
import { isPubliclyReadableDrop, listVisiblePintDrops } from "@/lib/pintDrops";
import { pintDropFromRow, requestedIdByStoredId, toDTO, type PintDropDTO } from "@/lib/pintDropsStore";
import { admin, selectStore } from "@/lib/storeBackend";

async function readDurablePrices(ids: readonly string[]) {
  const rows = await everyIdPage((cursor) => {
    const query = admin().from(PINT_DROPS_TABLE).select("*")
      .eq("status", "visible")
      .in("visibility", ["public", "anonymous"])
      .in("venue_id", ids)
      .not("price_gbp", "is", null)
      .order("id", { ascending: true })
      .limit(KEYSET_PAGE);
    return cursor === null ? query : query.gt("id", cursor);
  });
  return rows.map(pintDropFromRow);
}

export async function publicPricedDropsByVenue(venueIds: readonly string[]): Promise<Map<string, PintDropDTO[]>> {
  const byVenue = new Map<string, PintDropDTO[]>();
  if (venueIds.length === 0) return byVenue;
  const requestedOf = await requestedIdByStoredId(venueIds);
  const read = selectStore(async (ids: readonly string[]) => ids.flatMap(listVisiblePintDrops), readDurablePrices);
  const drops = await read([...requestedOf.keys()]);
  const publicPrices = drops.filter((drop) =>
    drop.priceGbp !== null && isPubliclyReadableDrop(drop) && drop.provenance !== "demo",
  );
  for (const drop of await dropWithdrawnAuthors(publicPrices, (drop) => drop.handle)) {
    const venueId = requestedOf.get(drop.venueId);
    if (!venueId) continue;
    const group = byVenue.get(venueId) ?? [];
    group.push(toDTO(drop));
    byVenue.set(venueId, group);
  }
  return byVenue;
}
