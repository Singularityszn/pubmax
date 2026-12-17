import { publicApiError } from "@/lib/apiError";
import { jsonNoStore } from "@/lib/apiResponses";
import { parseCityId } from "@/lib/cities";
import { cityForPoint } from "@/lib/cityBounds.mjs";
import { deriveCommunityPriceActor } from "@/lib/communityPriceActor";
import { dealPriceStore } from "@/lib/dealPriceStore";
import { haversineKm } from "@/lib/haversine";
import { localSlots, type LocalOffer } from "@/lib/localOffers";
import { tryGetNightArea } from "@/lib/nightAreas";
import { offerDays } from "@/lib/operatorOffers";
import { isLimited } from "@/lib/pintDrops";
import { publishedOffers } from "@/lib/publishedOffers";
import { TONIGHT_NEAR_KM } from "@/lib/tonightDestination";
import { lookupUkBasePubs } from "@/lib/ukBaseIndex";
import { isUkBaseId } from "@/lib/ukBasePubs";
import { loadVenueAliasResolver } from "@/lib/venueAliases";
import { lookupCanonicalVenue } from "@/lib/venueIndex";
import { isPubVenueKind } from "@/lib/venueKindFilters";
import { isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";

type Place = Pick<LocalOffer, "name" | "lat" | "lng">;

function areaFilter(params: URLSearchParams) {
  if (params.size !== 2) return null;
  const city = parseCityId(params.get("city"));
  if (city) return (pub: Place) => cityForPoint(pub.lat, pub.lng) === city;
  const area = tryGetNightArea(params.get("to"));
  const anchors = area ? [area.centre] : publishedOffers.filter((pub) => pub.area === params.get("area"));
  if (!anchors.length) return null;
  return (pub: Place) => anchors.some((centre) =>
    haversineKm([centre.lng, centre.lat], [pub.lng, pub.lat]) <= TONIGHT_NEAR_KM);
}

async function places(ids: string[]) {
  const found = new Map<string, Place>();
  const base = ids.filter(isUkBaseId);
  if (base.length) {
    for (const [id, result] of await lookupUkBasePubs(base)) {
      if (result.status === "unavailable") throw new Error("Pub list unavailable.");
      if (result.status === "ready" && !result.pub.unnamed) found.set(id, result.pub);
    }
  }
  for (const id of ids) {
    if (isUkBaseId(id) || isVerifiedClosedVenue(id)) continue;
    const result = await lookupCanonicalVenue(id);
    if (result.status === "unavailable") throw new Error("Venue list unavailable.");
    if (result.status === "found" && !result.venue.retired && isPubVenueKind(result.venue.kind)) {
      found.set(id, result.venue);
    }
  }
  return found;
}

async function reports(day: string, now: number, nearby: (pub: Place) => boolean) {
  const rows = await dealPriceStore().recentForDay(day, now);
  if (!rows.length) return [];
  const aliases = await loadVenueAliasResolver();
  if (aliases.status !== "ready") throw new Error("Venue aliases unavailable.");
  const current = rows.map((row) => ({ ...row, venueId: aliases.canonical(row.venueId) }));
  const pubs = await places([...new Set(current.map((row) => row.venueId))]);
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
      return publicApiError("Too many requests, slow down.", "RATE_LIMITED", 429, { retryable: true });
    }
    const offers = await reports(day, now, nearby);
    return jsonNoStore({ offers: offers.slice(0, 100), partial: offers.length > 100 });
  } catch {
    return publicApiError("Local deals are unavailable.", "UNAVAILABLE", 503, { retryable: true });
  }
}
