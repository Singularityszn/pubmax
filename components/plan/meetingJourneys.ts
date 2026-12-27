import { getCity, pointInCityBounds } from "@/lib/cities";
import { usesLondonPriceIndex } from "@/lib/cityVenueIds";
import { coarsenViewerPoint } from "@/lib/geo";
import { haversineKm } from "@/lib/haversine";
import type { NightArea } from "@/lib/nightAreas";
import { discardBody } from "@/lib/responseBody";
import { legMinutes } from "@/lib/routeLegs";
import { optimalJourney, parseJourneys, type JourneyPoint } from "@/lib/venueJourney";
import type { Venue } from "@/lib/venues";

export async function readMeetingVenues(ids: string[], signal: AbortSignal) {
  const venues = await Promise.all(ids.map(async (id) => {
    try {
      const response = await fetch(`/api/venue/${encodeURIComponent(id)}`, {
        cache: "no-store", signal, headers: { accept: "application/json" },
      });
      if (!response.ok) { discardBody(response); return null; }
      const { venue } = await response.json() as { venue?: Venue };
      if (!venue || (venue.id && venue.id !== id) || !Number.isFinite(venue.latitude) || !Number.isFinite(venue.longitude)
        || Math.abs(venue.latitude) > 90 || Math.abs(venue.longitude) > 180) return null;
      return venue;
    } catch { return null; }
  }));
  return new Map(ids.map((id, i) => [id, venues[i] ?? null]));
}

export function londonDestination(id: string, venue: Venue) {
  return usesLondonPriceIndex(id) && pointInCityBounds(venue.latitude, venue.longitude, getCity("london"));
}

export function walkFrom(area: NightArea, venue: Venue) {
  return Math.max(1, legMinutes(haversineKm([area.centre.lng, area.centre.lat], [venue.longitude, venue.latitude])));
}

async function route(from: JourneyPoint, to: JourneyPoint, signal: AbortSignal) {
  const origin = coarsenViewerPoint(from);
  const stop = coarsenViewerPoint(to);
  try {
    const res = await fetch("/api/citymcp/journey", {
      method: "POST", signal, cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ fromLat: origin.lat, fromLng: origin.lng, toLat: stop.lat, toLng: stop.lng, limit: 3 }),
    });
    if (!res.ok) { discardBody(res); return null; }
    const body = await res.json();
    const best = !body.error && optimalJourney(parseJourneys(body.journeys).filter((item) => item.durationMinutes > 0));
    return best ? { minutes: Math.ceil(best.durationMinutes), modes: best.legs.map((leg) => leg.mode) } : null;
  } catch { return null; }
}

export type Routed = { minutes: number[]; modes: string[] };

export async function routeMeetings(venues: Map<string, Venue | null>, origins: NightArea[], signal: AbortSignal) {
  const results = new Map<string, Routed>();
  const jobs = [...venues].flatMap(([id, venue]) => !venue || !londonDestination(id, venue) ? [] :
    origins.map((area) => async () => {
      const answer = await route(area.centre, { lat: venue.latitude, lng: venue.longitude }, signal);
      if (answer) {
        const row = results.get(id) ?? { minutes: [], modes: [] };
        row.minutes.push(answer.minutes);
        row.modes.push(...answer.modes);
        results.set(id, row);
      }
    }));
  // Match the crawl planner's four concurrent legs, even on a long Plan.
  await Promise.all(Array.from({ length: Math.min(jobs.length, 4) }, async () => {
    for (let job = jobs.shift(); job && !signal.aborted; job = jobs.shift()) await job();
  }));
  for (const [id, row] of results) if (row.minutes.length !== origins.length) results.delete(id);
  return results;
}
