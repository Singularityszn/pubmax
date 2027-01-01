import { publicApiError } from "@/lib/apiError";
import { jsonNoStore } from "@/lib/apiResponses";
import { parseCityId } from "@/lib/cities";
import { cityForPoint } from "@/lib/cityBounds.mjs";
import { deriveCommunityPriceActor } from "@/lib/communityPriceActor";
import { dealPriceStore } from "@/lib/dealPriceStore";
import { haversineKm } from "@/lib/haversine";
import { localSlots, type LocalOffer } from "@/lib/localOffers";
import { tryGetNightArea } from "@/lib/nightAreas";
import { offerPlaces, type OfferPlace } from "@/lib/offerPlaces.server";
import { offerDays } from "@/lib/operatorOffers";
import { isLimited } from "@/lib/pintDrops";
import { publishedOffers } from "@/lib/publishedOffers";
import { TONIGHT_NEAR_KM } from "@/lib/tonightDestination";
import { loadVenueAliasResolver } from "@/lib/venueAliases";

function areaFilter(params: URLSearchParams) {
  if (params.size !== 2) return null;
  const city = parseCityId(params.get("city"));
  if (city) return (pub: OfferPlace) => cityForPoint(pub.lat, pub.lng) === city;
  const area = tryGetNightArea(params.get("to"));
  const anchors = area ? [area.centre] : publishedOffers.filter((pub) => pub.area === params.get("area"));
  if (!anchors.length) return null;
  return (pub: OfferPlace) => anchors.some((centre) =>
    haversineKm([centre.lng, centre.lat], [pub.lng, pub.lat]) <= TONIGHT_NEAR_KM);
}

async function reports(day: string, now: number, nearby: (pub: OfferPlace) => boolean) {
  const rows = await dealPriceStore().recentForDay(day, now);
  if (!rows.length) return [];
  const aliases = await loadVenueAliasResolver();
  if (aliases.status !== "ready") throw new Error("Venue aliases unavailable.");
  const current = rows.map((row) => ({ ...row, venueId: aliases.canonical(row.venueId) }));
  const pubs = await offerPlaces([...new Set(current.map((row) => row.venueId))], "reports");
  const offers = new Map<string, LocalOffer>();
  for (const row of current.sort((a, b) => Date.parse(b.reportedAt) - Date.parse(a.reportedAt))) {
    const pub = pubs.get(row.venueId);
    if (!pub || !nearby(pub)) continue;
    const { venueId, drink, drinkCategory, measure, measureLabel, schedule, conditions, priceGbp, endDate, reportedAt } = row;
    const key = JSON.stringify([venueId, drinkCategory, drink, measure, measureLabel, schedule, conditions]);
    if (offers.has(key)) continue;
    const { name, lat, lng } = pub;
    const offer = { venueId, name, lat, lng, drink, drinkCategory, measure, measureLabel, schedule, conditions, priceGbp, endDate, reportedAt };
    if (localSlots(offer, day, "", now).length) offers.set(key, offer);
  }
  return [...offers.values()];
}

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const now = Date.now();
  const day = params.get("day");
  const nearby = areaFilter(params);
  if (!day || !offerDays(now).includes(day) || !nearby) {
    return publicApiError("Choose an area and a day this week.", "INVALID_REQUEST", 400);
  }
  try {
    const key = "offer-read:" + (deriveCommunityPriceActor(request) ?? "anon");
    if (await isLimited(key, key, 60, 60_000, { read: true })) {
      return publicApiError("Wait a moment, then try again.", "RATE_LIMITED", 429, { retryable: true });
    }
    const offers = await reports(day, now, nearby);
    return jsonNoStore({ offers: offers.slice(0, 100), partial: offers.length > 100 });
  } catch {
    return publicApiError("We couldn't load local deals. Try again.", "UNAVAILABLE", 503, { retryable: true });
  }
}
