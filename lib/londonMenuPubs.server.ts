import "server-only";
import { isComparisonPub } from "@/lib/comparisonPubs.server";
import type { DrinkPriceUpdate } from "@/lib/drinkPriceUpdates";
import { genuineTeaListing } from "@/lib/genuineTea";
import { londonBasePubs, londonBoroughAt, samePremises } from "@/lib/londonBasePubs.server";
import { loadPintPriceLandingVenuesOrThrow } from "@/lib/pintPriceLandingDataset.server";
import { slimVenueToPin } from "@/lib/slimPins";
import { ukPriceBundleRowsByVenue } from "@/lib/ukPriceBundle.server";
import { loadVenueAliasResolver } from "@/lib/venueAliases";
import { namedBundleMenuUpdates } from "@/lib/venuePriceUpdates";
import type { Venue } from "@/lib/venues";

export function londonMenuDrinkType({ category, drinkName, servingSize }: DrinkPriceUpdate) {
  if (genuineTeaListing({ category, drinkLabel: drinkName, servingSize })) return "tea";
  if (category === "coffee") return "coffee";
  if (category === "soft-drink") return "soft drinks";
  if (category === "other" && /^hot chocolate$/i.test(drinkName)) return "hot chocolate";
  return null;
}

async function loadNationalMenus() {
  const [curated, bundle, aliases, local] = await Promise.all([
    loadPintPriceLandingVenuesOrThrow(), ukPriceBundleRowsByVenue(), loadVenueAliasResolver({ joined: false }),
    londonBasePubs(),
  ]);
  if (bundle.status === "unavailable" || aliases.status !== "ready") throw new Error("London menu index unavailable");

  const candidates = local.flatMap(pub => {
    const { id, lat, lng, address, name, kind } = pub;
    if (pub.unnamed || pub.curatedVenueId || aliases.canonical(id) !== id || aliases.retired(id)) return [];
    const rows = bundle.byVenue.get(id);
    if (!rows?.some(row => row.standing === "listed" && row.drinkLabel && row.category !== "beer")) return [];
    const borough = londonBoroughAt(lat, lng);
    if (!borough || rows.some(row => row.name && row.name !== name)) return [];
    const venue = { id, name, lat, lng, kind, borough };
    return isComparisonPub({ status: "found", canonicalId: id, venue }) ? [{ ...venue, address }] : [];
  });
  const pubs: Venue[] = [];
  for (const pub of candidates) {
    const { id, address } = pub;
    // Do not rank both or transfer a menu to the neighbouring pin.
    if (curated.some(p => samePremises({ lat: p.latitude, lng: p.longitude }, pub)) ||
        candidates.some(p => p !== pub && (p.id === id || samePremises(p, pub)))) continue;
    const drinks = namedBundleMenuUpdates(bundle.byVenue.get(id) ?? []);
    if (drinks.some(londonMenuDrinkType)) {
      pubs.push({ ...slimVenueToPin({ ...pub, cheapestPrice: null }), address });
    }
  }
  return pubs;
}

let national: Promise<Venue[]> | undefined;

export function nationalLondonMenuPubs() {
  return national ??= loadNationalMenus().catch(error => {
    national = undefined;
    throw error;
  });
}
