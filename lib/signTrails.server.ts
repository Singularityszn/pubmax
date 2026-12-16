import "server-only";

import { getCity } from "@/lib/cities";
import { haversineMeters } from "@/lib/greatCircle.mjs";
import { readCityVenueIndex } from "@/lib/venueIndex";
import { isPublicRankablePub } from "@/lib/venueKindFilters";
import { isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";
import { venueMapUrl } from "@/lib/venueMapUrl";

const trails = [
  { city: "liverpool", stops: [["lion", "venue-liv-hcdl5d"], ["crown", "venue-liv-1kg0bju"], ["ship", "venue-liv-72osc2"]] },
  { city: "bristol", stops: [["lion", "venue-bri-1wbwyls"], ["crown", "venue-bri-1nib2y1"], ["ship", "venue-bri-11k57ut"]] },
  { city: "leeds", stops: [["crown", "venue-lds-1925yiv"], ["ship", "venue-lds-41my4g"], ["lion", "venue-lds-1p3p1tf"]] },
  { city: "bath", stops: [["lion", "venue-bat-6af093"], ["bell", "venue-bat-1n3cmm6"], ["star", "venue-bat-1ihs2l6"]] },
  { city: "glasgow", stops: [["star", "venue-glw-1d83ylf"], ["ship", "venue-glw-1czwxtw"], ["bell", "venue-glw-1q0inx2"]] },
  { city: "manchester", stops: [["lion", "venue-mcr-1in9rh"], ["moon", "venue-mcr-170e9cm"], ["crown", "venue-mcr-299x69"]] },
  { city: "oxford", stops: [["lion", "venue-oxf-1q58u38"], ["crown", "venue-oxf-1duoisr"], ["moon", "venue-oxf-1yuff35"]] },
  { city: "london", stops: [["lion", "venue-15i2wst"], ["crown", "venue-1t8siin"], ["ship", "venue-mz6byd"]] },
] as const;

export type SignTrail = Awaited<ReturnType<typeof signTrails>>[number];

export async function signTrails() {
  const areas = await Promise.all(trails.map(async ({ city, stops }) => {
    const region = getCity(city);
    if (!region.enabled) return [];
    const index = await readCityVenueIndex(region);
    const pubs = stops.flatMap(([sign, id]) => {
      const pin = index?.get(id)?.slimVenue;
      if (!pin || pin.id !== id || pin.retired || isVerifiedClosedVenue(id) || !isPublicRankablePub(pin)) return [];
      if (!pin.name.toLowerCase().split(/[^a-z]+/).includes(sign)) return [];
      return [{ sign, pin }];
    });
    if (pubs.length !== 3) return [];
    const distance = pubs.reduce((total, { pin }, i) => {
      const last = pubs[i - 1]?.pin;
      return last ? total + haversineMeters(last.lat, last.lng, pin.lat, pin.lng) : total;
    }, 0);
    if (!Number.isFinite(distance) || distance > 2_000) return [];
    return [{
      city,
      area: city === "london" ? "Soho, London" : region.displayName,
      stops: pubs.map(({ sign, pin }) => ({ sign, name: pin.name, href: venueMapUrl(pin.id) })),
    }];
  }));
  return areas.flat();
}
