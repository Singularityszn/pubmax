import "server-only";

import { recentCheapestPintPrice } from "@/lib/cheapestPintFreshness";
import { londonDayKey } from "@/lib/londonHour";
import { londonMenuDrinkType, nationalLondonMenuPubs } from "@/lib/londonMenuPubs.server";
import { newestReadDate } from "@/lib/sitemapLastModified";
import { authoritativeBundleRows, type UkPriceBundleRow } from "@/lib/ukPriceBundle";
import { ukPriceBundleReader } from "@/lib/ukPriceBundle.server";
import { namedBundleMenuUpdates } from "@/lib/venuePriceUpdates";

async function searchableLondonMenu(id: string, rows: readonly UkPriceBundleRow[]) {
  const recent = recentCheapestPintPrice(londonDayKey(Date.now()));
  const ownMenu = rows.filter(row => row.venueId === id && row.name && row.lane === "site-harvest" && recent(row.observedAt));
  const types = new Set<string>();
  const labels = new Set<string>();
  for (const drink of namedBundleMenuUpdates(ownMenu)) {
    const type = londonMenuDrinkType(drink);
    if (!type) continue;
    labels.add(drink.drinkName.trim().toLowerCase());
    types.add(type);
  }
  // Require a real choice. Two sizes of one drink do not make a menu.
  if (labels.size < 2) return null;
  const pub = (await nationalLondonMenuPubs()).find(candidate => candidate.id === id);
  if (!pub) return null;
  const lastModified = newestReadDate(authoritativeBundleRows(rows).map(row => row.observedAt));
  return {
    id,
    name: pub.name,
    address: pub.address,
    lat: pub.latitude,
    lng: pub.longitude,
    borough: pub.primaryBorough,
    choices: new Intl.ListFormat("en-GB").format(types),
    lastModified,
  };
}

export async function searchableLondonMenus() {
  const [pubs, bundle] = await Promise.all([nationalLondonMenuPubs(), ukPriceBundleReader()]);
  if (bundle.status !== "ready") throw new Error("London menu prices unavailable");
  const menus = await Promise.all(pubs.map(({ id }) => searchableLondonMenu(id, bundle.rowsFor(id))));
  return menus.filter(menu => menu !== null);
}
