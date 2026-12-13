import { nearbyCoffeePint } from "@/lib/coffeePintPairing";
import { loadNearbyPricedVenues } from "@/lib/venuesSlim";

export async function loadCoffeePintVenues(cafe: { lat: number; lng: number }) {
  const pack = await loadNearbyPricedVenues("london");
  if (pack.status !== "ready") throw new Error("Price pack unavailable");
  const venues = pack.rows.filter((venue) => nearbyCoffeePint(cafe, venue) !== null);
  return { venues, incomplete: venues.some((venue) => !venue.cheapestPint?.trim()) };
}
