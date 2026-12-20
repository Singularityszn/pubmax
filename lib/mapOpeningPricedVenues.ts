import type { SlimVenue } from "@/lib/venuesSlim";
import { CLUSTER_MAX_ZOOM, CLUSTER_PRICE_KEY_NONE, CLUSTER_RADIUS_PX } from "@/lib/mapClusterSource";
import { clusterAtZoom, groundOffsetPx, MAP_OPENING_PREVIEW_CAMERA, projectAtCamera } from "@/lib/mapOpeningPreview";
import { PHONE_OPENING_OFFSET_Y } from "@/lib/phoneOpeningFrame";
import { formatPinPriceLabel, pubsToGeoJSON } from "@/lib/mapGeoJson";
import { slimVenuesToPins } from "@/lib/slimPins";
import { defaultVenueKindVisibility, filterVenuesByKind, isPubVenue } from "@/lib/venueKindFilters";

export type OpeningPricedVenue = {
  id: string;
  name: string;
  figure: string;
  /** Where the map's first frame draws this figure: the pub, or the disc it is the cheapest in. */
  lng: number;
  lat: number;
  x: number;
  y: number;
};

type Cheapest = { key: number; price: number; id: string; name: string; label: string };

/**
 * The prices the map's first frame draws at the opening camera, each said by
 * its pub: a pub drawn alone, or the cheapest pub of a disc, at the disc's
 * place. The document shows some of these figures where the map will draw
 * them, so nothing moves when the map takes over. A pub `accept` turns down
 * takes its figure out; another pub never answers for it.
 */
export function openingPricedVenues(
  rows: readonly SlimVenue[],
  accept: (id: string) => boolean = () => true,
): OpeningPricedVenue[] {
  const venues = filterVenuesByKind(slimVenuesToPins([...rows]), defaultVenueKindVisibility());
  const pubs = new Set(venues.filter(isPubVenue).map(({ id }) => id));
  const features = pubsToGeoJSON(venues, new Map(), null).features;
  const drawn = clusterAtZoom<GeoJSON.GeoJsonProperties, Cheapest>(
    features.map((feature) => {
      const [lng, lat] = (feature.geometry as GeoJSON.Point).coordinates as [number, number];
      return { lng, lat, properties: feature.properties };
    }),
    {
      radiusPx: CLUSTER_RADIUS_PX,
      maxZoom: CLUSTER_MAX_ZOOM,
      zoom: Math.floor(MAP_OPENING_PREVIEW_CAMERA.zoom),
      singles: true,
      map: (properties) => {
        const price = properties?.clusterPrice;
        const bucket = typeof properties?.bucket === "number" ? properties.bucket : 3;
        return {
          key: typeof price === "number" ? Math.round(price * 100) * 10 + Math.min(bucket, 3) : CLUSTER_PRICE_KEY_NONE,
          price: typeof price === "number" ? price : NaN,
          id: typeof properties?.id === "string" ? properties.id : "",
          name: typeof properties?.name === "string" ? properties.name : "",
          label: typeof properties?.priceLabel === "string" ? properties.priceLabel : "",
        };
      },
      reduce: (into, next) => {
        if (next.key < into.key) Object.assign(into, next);
      },
    },
  );
  const candidates = drawn.flatMap(({ count, lng, lat, props }) => {
    const figure = count > 1 ? formatPinPriceLabel(props.price) : props.label;
    if (props.key === CLUSTER_PRICE_KEY_NONE || !figure || !props.name || !pubs.has(props.id) || !accept(props.id)) return [];
    const { x, y } = groundOffsetPx(lng, lat, MAP_OPENING_PREVIEW_CAMERA);
    return [{ id: props.id, name: props.name, figure, lng, lat, x, y, key: props.key }];
  }).sort((a, b) => a.key - b.key || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const points: { x: number; y: number }[] = [];
  const result: OpeningPricedVenue[] = [];
  for (const { key: _key, ...venue } of candidates) {
    const point = projectAtCamera(venue.lng, venue.lat, MAP_OPENING_PREVIEW_CAMERA, 390, 844, PHONE_OPENING_OFFSET_Y);
    if (point.x < 40 || point.x > 350 || point.y < 40 || point.y > 804) continue;
    if (points.some((other) => Math.abs(point.x - other.x) < 72 && Math.abs(point.y - other.y) < 72)) continue;
    points.push(point);
    result.push(venue);
  }
  return result;
}
