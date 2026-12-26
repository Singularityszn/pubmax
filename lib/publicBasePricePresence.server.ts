import "server-only";
import { isRecordedPintPrice } from "@/lib/beerPintServing";
import type { PublicPricePresence } from "@/lib/publicPricePresence";
import { currentBaseListedPint } from "@/lib/ukBasePublishedPrices";
import { lookupUkBasePubs } from "@/lib/ukBaseIndex";
import { loadVenueAliasResolver } from "@/lib/venueAliases";
import { readLoggedPintVenueIds } from "@/lib/loggedPintPresence.server";
import { ukPriceBundleRowsByVenue } from "@/lib/ukPriceBundle.server";
import { readPublicPricePresence } from "@/lib/publicPricePresence.server";
import { venuePriceUpdatesFor } from "@/lib/priceUpdates.server";
import { venueMenuLookupKeys } from "@/lib/venueMenu";
import { MAX_PUBLIC_PRICE_VENUES } from "@/lib/publicPricePresence";
import { groupsOf } from "@/lib/groupsOf";

/** All price groups must see the same result if a requested pub file fails. */
export async function readPublicBasePricePresence(ids: readonly string[]): Promise<Record<string, PublicPricePresence>> {
  if (!ids.length) return {};
  const pubs = lookupUkBasePubs(ids);
  const groups = await Promise.all(groupsOf(ids, MAX_PUBLIC_PRICE_VENUES).map((group) => readGroup(group, pubs)));
  return Object.assign({}, ...groups);
}

async function readGroup(
  ids: readonly string[],
  basePubs: ReturnType<typeof lookupUkBasePubs>,
): Promise<Record<string, PublicPricePresence>> {
  const result = Object.fromEntries(ids.map((id) => [id, "unknown" as PublicPricePresence]));
  try {
    const [pubs, aliases, published] = await Promise.all([
      basePubs, loadVenueAliasResolver(), loadVenueAliasResolver({ joined: false }),
    ]);
    if (aliases.status !== "ready" || published.status !== "ready") return result;
    const owners = [...new Set(ids.flatMap((id) => {
      const lookup = pubs.get(id);
      return lookup?.status === "ready" && lookup.pub.curatedVenueId ? [lookup.pub.curatedVenueId] : [];
    }))];
    const [logged, bundle, ownerPresence] = await Promise.allSettled([
      readLoggedPintVenueIds(ids),
      ukPriceBundleRowsByVenue(),
      owners.length ? readPublicPricePresence(owners) : Promise.resolve({} as Record<string, PublicPricePresence>),
    ]);
    await Promise.all(ids.map(async (id) => {
      const pub = pubs.get(id);
      if (pub?.status !== "ready") return;
      const keys = published.storedIds(id);
      const owner = pub.pub.curatedVenueId;
      const menuKeys = [...keys, ...venueMenuLookupKeys({ id, name: pub.pub.name, sourceName: pub.pub.sourceName, address: pub.pub.address, latitude: pub.pub.lat, longitude: pub.pub.lng, prices: [] })];
      const updates = await venuePriceUpdatesFor(menuKeys).catch(() => null);
      // A bare legacy beer row has no displayable base pint. Use the sheet’s serving rule.
      if (pub.pub.listedPint || (logged.status === "fulfilled" && logged.value.has(aliases.canonical(id))) ||
        keys.some((key) => bundle.status === "fulfilled" && currentBaseListedPint(bundle.value.byVenue.get(key) ?? [])) ||
        updates?.drink.some((row) => row.lane !== "demo" && isRecordedPintPrice({ ...row, drinkLabel: row.drinkName })) ||
        (owner && ownerPresence.status === "fulfilled" && ownerPresence.value[owner] === "present")) {
        result[id] = "present";
      } else if (updates !== null && logged.status === "fulfilled" && bundle.status === "fulfilled" && bundle.value.status !== "unavailable" &&
        (!owner || (ownerPresence.status === "fulfilled" && ownerPresence.value[owner] === "absent"))) {
        result[id] = "absent";
      }
    }));
  } catch {
    return result;
  }
  return result;
}
