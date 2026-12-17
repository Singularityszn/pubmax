import "server-only";

import { getCity } from "@/lib/cities";
import { haversineMeters } from "@/lib/greatCircle.mjs";
import { formatSelectionHint } from "@/lib/mapSelectionHistory";
import { lookupUkBasePubs } from "@/lib/ukBaseIndex";
import { UK_NATIONAL_MAP_HREF } from "@/lib/ukNationalBrowse";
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
  { city: "belfast", area: "Belfast", stops: [["crown", "venue-uk-w440735700"], ["cat", "venue-uk-n86453022"], ["star", "venue-uk-n469388244"]] },
  { city: "cardiff", area: "Cardiff", stops: [["prince", "venue-uk-n13038195354"], ["cottage", "venue-uk-n1001272704"], ["bell", "venue-uk-n11003047705"]] },
] as const;

export type SignTrail = Awaited<ReturnType<typeof signTrails>>[number];

export async function signTrails() {
  const national = lookupUkBasePubs(trails.flatMap(trail => "area" in trail ? trail.stops.map(([, id]) => id) : []));
  const areas = await Promise.all(trails.map(async trail => {
    const { city, stops } = trail;
    const region = "area" in trail ? null : getCity(city);
    if (region && !region.enabled) return [];
    const index = region ? await readCityVenueIndex(region) : null;
    const base = region ? null : await national;
    const pubs = stops.flatMap(([sign, id]) => {
      const entry = base?.get(id);
      const pin = entry?.status === "ready" && !entry.pub.curatedVenueId && !entry.pub.unnamed
        ? entry.pub : index?.get(id)?.slimVenue;
      if (!pin || pin.id !== id || ("retired" in pin && pin.retired) || isVerifiedClosedVenue(id) || !isPublicRankablePub(pin)) return [];
      if (!pin.name.toLowerCase().split(/[^a-z]+/).includes(sign)) return [];
      const href = base
        ? `${UK_NATIONAL_MAP_HREF}&${new URLSearchParams({ sel: id, at: formatSelectionHint(pin.lat, pin.lng) })}` as const
        : venueMapUrl(id);
      return [{ sign, pin, href }];
    });
    if (pubs.length !== 3) return [];
    const distance = pubs.reduce((total, { pin }, i) => {
      const last = pubs[i - 1]?.pin;
      return last ? total + haversineMeters(last.lat, last.lng, pin.lat, pin.lng) : total;
    }, 0);
    if (!Number.isFinite(distance) || distance > 2_000) return [];
    return [{
      city,
      area: "area" in trail ? trail.area : city === "london" ? "Soho, London" : getCity(city).displayName,
      stops: pubs.map(({ sign, pin, href }) => ({ sign, name: pin.name, href })),
    }];
  }));
  return areas.flat();
}
