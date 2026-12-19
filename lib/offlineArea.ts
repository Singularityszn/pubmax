import { cheapestDrinksInArea } from "@/lib/areaButton";
import { getCity } from "@/lib/cities";
import { MAP_DATA_REVISION } from "@/lib/mapDataRevision";
import { tryGetNightArea } from "@/lib/nightAreas";
import { slimVenuesToPins } from "@/lib/slimPins";
import { venueDirectionsUrl } from "@/lib/venueJourney";
import { isPublicRankablePub } from "@/lib/venueKindFilters";
import { normalizedRowsFromPayload } from "@/lib/venuesSlim";
import { isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";

const STORE = "pubmax-offline-areas-v1";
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
      address: pub.address,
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

export async function savedAreaSlugs() {
  if (!("caches" in window) || !("serviceWorker" in navigator)) return null;
  if (!(await caches.has(STORE))) return [];
  const entries = await (await caches.open(STORE)).keys();
  return entries.flatMap(({ url }) => {
    const slug = new URL(url).searchParams.get("area");
    return slug && tryGetNightArea(slug) ? [slug] : [];
  });
}

async function publicFile(path: string, kind: string) {
  const response = await fetch(path, { credentials: "omit", cache: "no-store", redirect: "error" });
  if (!response.ok || !response.headers.get("content-type")?.includes(kind)) throw new Error("Read failed");
  return response;
}

export async function saveOfflineArea(slug: string) {
  const area = tryGetNightArea(slug);
  const saved = await savedAreaSlugs();
  if (!area || !saved || !navigator.serviceWorker.controller) return "unavailable";
  if (saved.length >= LIMIT && !saved.includes(slug)) return "full";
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
  const cache = await caches.open(STORE);
  await Promise.all([cache.put(PAGE, page), cache.put(SCRIPT, script)]);
  // Publish last so a failed save never replaces an earlier list with a partial one.
  await cache.put(ENTRY + encodeURIComponent(slug), Response.json(pack));
  return "saved";
}
