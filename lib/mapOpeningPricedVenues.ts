import type { SlimVenue } from "@/lib/venuesSlim";
import { CLUSTER_PRICE_KEY_NONE } from "@/lib/mapClusterSource";
import { groundOffsetPx, MAP_OPENING_PREVIEW_CAMERA, openingMarks, projectAtCamera, type OpeningCameraPose } from "@/lib/mapOpeningPreview";
import { openingVenueFeatures } from "@/lib/mapOpeningPreviewDiscs";
import { PHONE_OPENING_OFFSET_Y } from "@/lib/phoneOpeningFrame";
import { formatPinPriceLabel } from "@/lib/formatGbp";
import { isPubVenue } from "@/lib/venueKindFilters";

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
  camera: OpeningCameraPose = MAP_OPENING_PREVIEW_CAMERA,
): OpeningPricedVenue[] {
  const { venues, features } = openingVenueFeatures(rows);
  const pubs = new Set(venues.filter(isPubVenue).map(({ id }) => id));
  const candidates = openingMarks(features, camera).flatMap(({ count, lng, lat, props }) => {
    const figure = count > 1 ? formatPinPriceLabel(props.minPrice) : props.leafLabel;
    if (props.minPriceKey === CLUSTER_PRICE_KEY_NONE || !figure || !props.leafName || !pubs.has(props.leafId) || !accept(props.leafId)) return [];
    const { x, y } = groundOffsetPx(lng, lat, camera);
    return [{ id: props.leafId, name: props.leafName, figure, lng, lat, x, y, key: props.minPriceKey }];
  }).sort((a, b) => a.key - b.key || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const points: { x: number; y: number }[] = [];
  const result: OpeningPricedVenue[] = [];
  for (const { key: _key, ...venue } of candidates) {
    const point = projectAtCamera(venue.lng, venue.lat, camera, 390, 844, PHONE_OPENING_OFFSET_Y);
    if (point.x < 40 || point.x > 350 || point.y < 40 || point.y > 804) continue;
    if (points.some((other) => Math.abs(point.x - other.x) < 72 && Math.abs(point.y - other.y) < 72)) continue;
    points.push(point);
    result.push(venue);
  }
  return result;
}
