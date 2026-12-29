import { COFFEE_PILOT_PATH, type CoffeePilotCafe } from "@/lib/coffeePilot";
import { isLondonVenueId } from "@/lib/londonVenueShards";
import { MAP_DATA_REVISION } from "@/lib/mapDataRevision";
import { discardBody } from "@/lib/responseBody";
import { COFFEE_PILOT_DRINKS } from "@/scripts/lib/coffeePilotArea.mjs";

function isCafe(value: unknown): value is CoffeePilotCafe {
  const cafe = value as Partial<CoffeePilotCafe> | null;
  return (
    typeof cafe?.id === "string" && isLondonVenueId(cafe.id) &&
    typeof cafe.name === "string" && typeof cafe.address === "string" &&
    Number.isFinite(cafe.lat) && Number.isFinite(cafe.lng) &&
    Array.isArray(cafe.prices) && cafe.prices.length > 0 &&
    cafe.prices.every((price) =>
      COFFEE_PILOT_DRINKS.includes(price?.drink) &&
      Number.isFinite(price.priceGbp) && price.priceGbp > 0 &&
      typeof price.sourceUrl === "string" && typeof price.observedAt === "string",
    )
  );
}

/** A failed read must offer a retry, never report that Shoreditch has no coffee. */
export async function loadCoffeePilotCafes(
  fetchImpl: typeof fetch = fetch,
): Promise<CoffeePilotCafe[]> {
  const response = await fetchImpl(`${COFFEE_PILOT_PATH}?v=${encodeURIComponent(MAP_DATA_REVISION)}`);
  if (!response.ok) {
    discardBody(response);
    throw new Error(`Coffee pilot answered ${response.status}`);
  }
  const cafes: unknown = await response.json();
  if (!Array.isArray(cafes) || !cafes.every(isCafe)) throw new Error("Coffee pilot is malformed");
  return cafes;
}
