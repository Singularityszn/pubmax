import { cheapestDrinksInArea } from "@/lib/areaButton";
import { getCity } from "@/lib/cities";
import { MAP_DATA_REVISION } from "@/lib/mapDataRevision";
import { tryGetNightArea } from "@/lib/nightAreas";
import { slimVenuesToPins } from "@/lib/slimPins";
import { readableVenueAddress } from "@/lib/venueDisplay";
import { venueDirectionsUrl } from "@/lib/venueJourney";
import { isPublicRankablePub } from "@/lib/venueKindFilters";
import { normalizedRowsFromPayload } from "@/lib/venuesSlim";
import { isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";
import { OFFLINE_AREA_CACHE, savedAreaSlugs } from "@/lib/savedAreaSlugs";

const PAGE = "/offline.html";
const SCRIPT = "/offline-area.js?v=1";
const ENTRY = "/offline.html?area=";
const LIMIT = 3;

// Rebuild the public list from one complete pack. The live map can contain
// private locations, personalised rankings and only a few of the area's cells.
function offlineArea(slug: string, data: unknown, revision: string) {
  const area = tryGetNightArea(slug);
  const pack = normalizedRowsFromPayload(data, revision);
  if (!area || !pack?.complete || !revision) return null;
  const venues = slimVenuesToPins(pack.rows.filter((row) =>
    isPublicRankablePub(row) && !isVerifiedClosedVenue(row.id)));
  const { lng, lat } = area.centre;
  const ranked = cheapestDrinksInArea(area, venues, { point: [lng, lat], origin: "map" });
  const pubs = ranked.map((row) => {
    const pub = venues.find((venue) => venue.id === row.id)!;
    return {
      id: pub.id,
      name: pub.name,
      address: readableVenueAddress(pub.address),
      walk: venueDirectionsUrl({ lat: pub.latitude, lng: pub.longitude }, null, { mode: "walking" }),
      pint: row.price === null ? null : {
        price: row.price,
        source: pub.priceSource ?? null,
        observedAt: row.observedAt ?? null,
      },
    };
  });
  return pubs.length ? { slug, area: area.name, city: getCity(area.cityId).displayName, revision,
    savedAt: new Date().toISOString(), pubs } : null;
}

async function publicFile(path: string, kind: string) {
  const response = await fetch(path, { credentials: "omit", cache: "no-store", redirect: "error" });
  if (!response.ok || !response.headers.get("content-type")?.includes(kind)) throw new Error("Read failed");
  return response;
}

async function checkCapacity(slug: string) {
  const saved = await savedAreaSlugs();
  if (!saved || !navigator.serviceWorker.controller) return "unavailable";
  if (saved.length >= LIMIT && !saved.some((area) => area === slug)) return "full";
  return null;
}

export async function saveOfflineArea(slug: string) {
  const area = tryGetNightArea(slug);
  if (!area) return "unavailable";
  const blocked = await checkCapacity(slug);
  if (blocked) return blocked;
  const path = getCity(area.cityId).slimVenuesPath;
  if (!path.startsWith("/data/")) return "unavailable";
  const revision = MAP_DATA_REVISION;
  const [data, page, script] = await Promise.all([
    publicFile(`${path}?v=${encodeURIComponent(revision)}&offline-area=1`, "json").then((r) => r.json()),
    publicFile(PAGE, "text/html"),
    publicFile(SCRIPT, "javascript"),
  ]);
  const pack = offlineArea(slug, data, revision);
  if (!pack) return "unavailable";
  // A second tab can take the last place while the first one downloads.
  const publish = async () => {
    const reason = await checkCapacity(slug);
    if (reason) return reason;
    const cache = await caches.open(OFFLINE_AREA_CACHE);
    await Promise.all([cache.put(PAGE, page), cache.put(SCRIPT, script)]);
    // Publish last so a failed save never replaces an earlier list with a partial one.
    await cache.put(ENTRY + encodeURIComponent(slug), Response.json(pack));
    return "saved";
  };
  return navigator.locks ? navigator.locks.request(OFFLINE_AREA_CACHE, publish) : publish();
}
