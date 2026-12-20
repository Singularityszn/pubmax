import { cheapestDrinksInArea } from "@/lib/areaButton";
import { getCity } from "@/lib/cities";
import { MAP_DATA_REVISION, reportMapDataRevisionSkew } from "@/lib/mapDataRevision";
import { tryGetNightArea } from "@/lib/nightAreas";
import { discardBody } from "@/lib/responseBody";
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
async function offlineArea(slug: string, data: unknown) {
  const area = tryGetNightArea(slug);
  if (!area || !data || typeof data !== "object" || !("rows" in data) || !Array.isArray(data.rows)) return null;
  const revision = "revision" in data && typeof data.revision === "string" ? data.revision.trim() : "";
  const digest = "d" in data && typeof data.d === "string" ? data.d : "";
  const pack = normalizedRowsFromPayload(data, revision);
  const valid = pack?.complete && pack.rows.length > 0 && !!revision && (area.cityId !== "london" || !!digest);
  if (revision !== MAP_DATA_REVISION) {
    reportMapDataRevisionSkew({ asset: "index", outcome: valid ? "adopted" : "refused",
      expected: MAP_DATA_REVISION, served: revision });
  }
  if (!pack || !valid) return null;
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
  if (!pubs.length) return null;
  // Non-London packs have no manifest digest. Compare their public rows,
  // excluding the revision that changes even on a code-only release.
  const identity = digest || Array.from(new Uint8Array(await crypto.subtle.digest(
    "SHA-256", new TextEncoder().encode(JSON.stringify(data.rows)),
  ))).join(".");
  const city = getCity(area.cityId);
  return { slug, area: area.name, city: city.displayName, path: city.slimVenuesPath,
    revision, identity, savedAt: new Date().toISOString(), pubs };
}

async function publicFile(path: string, kind: string) {
  const response = await fetch(path, {
    credentials: "omit", cache: "no-store", redirect: "error", referrerPolicy: "no-referrer",
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok || !response.headers.get("content-type")?.includes(kind)) {
    discardBody(response);
    throw new Error("Read failed");
  }
  return response;
}

async function shellFile(path: string, kind: string) {
  const file = await publicFile(path, kind);
  const headers = new Headers(file.headers);
  headers.delete("content-encoding");
  headers.delete("content-length");
  return new Response(await file.blob(), { headers });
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
    shellFile(PAGE, "text/html"),
    shellFile(SCRIPT, "javascript"),
  ]);
  const pack = await offlineArea(slug, data);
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
