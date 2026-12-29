import type { CityId } from "@/lib/cities";
import { formatPinPriceLabel } from "@/lib/formatGbp";
import { openingCameraFor, projectGround } from "@/lib/mapOpeningPreview";
import { openingPreviewDiscs } from "@/lib/mapOpeningPreviewDiscs";
import { openingPricedVenues } from "@/lib/mapOpeningPricedVenues";
import { PHONE_OPENING_OFFSET_Y } from "@/lib/phoneOpeningFrame";
import type { SlimVenue } from "@/lib/venuesSlim";

/** The price a pub's own row records, with its drink and its source, or null. */
function recordedPrice(row: SlimVenue | undefined) {
  const price = row?.cheapestPrice;
  const drink = row?.cheapestPint?.trim();
  const source = row?.priceSource?.trim();
  if (typeof price !== "number" || !drink || !source) return null;
  return { figure: formatPinPriceLabel(price), drink, source, date: row?.priceObservedAt ?? null };
}

type GroundPoint = { x: number; y: number };

// Half sizes in px before the camera's scale: a price's 44 px figure with the
// gap kept round it, and the note's box (components/map/mapOpeningPreview.css).
const PRICE_REACH = 22 + 10;
const NOTE_HALF = { x: 80, y: 15 };
/** Every screen height the note is held clear at, in px. */
const SCREEN_HEIGHTS = Array.from({ length: 57 }, (_, step) => 480 + step * 20);
// The note stays on the free map of the shortest screens it shows on
// (mapOpeningPreview.css hides it on shorter ones): under a phone's top
// chrome, above the foot chrome, and inside the narrowest phone.
const SHORT_PHONE = 540;
const SHORT_WIDE = 600;
const PHONE_TOP = 120;
const FOOT = 146;
const HALF_NARROWEST = 160 - 8;

/**
 * Where the "More pubs are loading." note stands on the map plane: the lowest
 * place, nearest the middle, where it covers no price at any screen height.
 * The plane draws the note and the prices with one camera, so a place clear
 * here is clear in the browser. Null when no place is clear: no note shows.
 */
export function openingNotePlace(prices: readonly GroundPoint[], pitchDeg: number): GroundPoint | null {
  const onScreen = (note: GroundPoint) => {
    const phone = projectGround(note, pitchDeg, SHORT_PHONE);
    const wide = projectGround(note, pitchDeg, SHORT_WIDE);
    return SHORT_PHONE / 2 + PHONE_OPENING_OFFSET_Y + phone.y - NOTE_HALF.y * phone.scale >= PHONE_TOP &&
      wide.y + NOTE_HALF.y * wide.scale <= SHORT_WIDE / 2 - FOOT &&
      Math.abs(phone.x) + NOTE_HALF.x * phone.scale <= HALF_NARROWEST;
  };
  const clear = (note: GroundPoint) => SCREEN_HEIGHTS.every((height) => {
    const at = projectGround(note, pitchDeg, height);
    return prices.every((price) => {
      const mark = projectGround(price, pitchDeg, height);
      return Math.abs(at.x - mark.x) >= NOTE_HALF.x * at.scale + PRICE_REACH * mark.scale ||
        Math.abs(at.y - mark.y) >= NOTE_HALF.y * at.scale + PRICE_REACH * mark.scale;
    });
  });
  for (let y = 200; y >= -120; y -= 8) {
    for (let step = 0; step <= 14; step++) {
      const place = { x: (step % 2 ? -1 : 1) * Math.ceil(step / 2) * 8, y };
      if (onScreen(place) && clear(place)) return place;
    }
  }
  return null;
}

/**
 * What a city map document draws before the engine, from the one file that
 * city's first frame reads. A figure is shown only when its pub's own row
 * records that price with its drink and its source.
 */
export function cityMapOpeningLayers(cityId: CityId, rows: readonly SlimVenue[]) {
  const camera = openingCameraFor(cityId);
  const byId = new Map(rows.map((row) => [row.id, row]));
  const earlyVenues = openingPricedVenues(rows, (id) => recordedPrice(byId.get(id)) !== null, camera).flatMap((pin) => {
    const price = recordedPrice(byId.get(pin.id));
    return price?.figure === pin.figure ? [{ ...pin, drink: price.drink, source: price.source, date: price.date }] : [];
  });
  const discs = openingPreviewDiscs(rows, camera);
  return { discs, ground: null, earlyVenues, note: openingNotePlace([...discs, ...earlyVenues], camera.pitch) };
}
