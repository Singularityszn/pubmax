import { useCallback, useEffect, useState, useSyncExternalStore } from "react";

import { rememberedAreaNamesView } from "@/lib/areaButton";
import type { CityId } from "@/lib/cities";
import type { MapChosenArea } from "@/lib/mapChosenArea";
import { mapChipLabelFor, mapPlaceNameFor } from "@/lib/mapPlaceName";
import { afterPinsVisible } from "@/lib/performanceMarks";
import { heldPlaceNames, loadPlaceNames, placeNameCellId, subscribePlaceNames } from "@/lib/placeNameCells";
import { publishShownPlace } from "@/lib/shownPlaceName";
import type { MapBounds } from "@/lib/slimShards";

type Point = { lat: number; lng: number };

/** How long the last name stands while the next one loads. Past it, a stale name is a false one. */
const HOLD_LAST_NAME_MS = 1_000;

/**
 * What the map calls the settled view, and the labels that follow from it. It
 * reads the names around the view only after the first prices, and only when
 * our own areas do not answer.
 */
export function useMapPlaceName({ cityId, center, bounds, arrival, unsettledName, chosen, viewer, reader, away }: {
  cityId: CityId;
  center: [number, number];
  /** Null until the camera first settles. */
  bounds: MapBounds | null;
  arrival: (Point & { name: string }) | null;
  unsettledName: string;
  chosen: MapChosenArea | null;
  /** The fix the reader's own ask gave. */
  viewer: Point | null;
  /** The reader's live position, when the browser already shares it. */
  reader: Point | null;
  /** The view left the city this page is about. */
  away: boolean;
}) {
  const cell = placeNameCellId(center);
  const nameAt = useSyncExternalStore(subscribePlaceNames, useCallback(() => heldPlaceNames(cell), [cell]), () => null);
  const view = bounds && mapPlaceNameFor({ cityId, center, bounds, arrival, nameAt });
  const wanted = view?.waiting ? cell : null;
  const [last, setLast] = useState<string | null>(null);
  const [lapsed, setLapsed] = useState<string | null>(null);
  if (view && !view.waiting && last !== view.name) setLast(view.name);
  if (!wanted && lapsed) setLapsed(null);
  useEffect(() => {
    if (!wanted) return;
    const cancelRead = afterPinsVisible(() => void loadPlaceNames(wanted));
    const timer = window.setTimeout(() => setLapsed(wanted), HOLD_LAST_NAME_MS);
    return () => { cancelRead(); window.clearTimeout(timer); };
  }, [wanted]);
  const placeName = !view ? unsettledName : wanted && lapsed !== wanted && last ? last : view.name;

  const here = reader ?? viewer;
  // Until the map settles somewhere new, a fresh choice has met no view yet
  // (the camera is still flying to it), so it keeps the button.
  const chosenKey = chosen ? `${chosen.cityId}:${chosen.slug}` : "";
  const [seen, setSeen] = useState<{ key: string; bounds: MapBounds | null }>({ key: "", bounds: null });
  if (seen.key !== chosenKey) setSeen({ key: chosenKey, bounds });
  const chosenNamesView = chosen !== null && rememberedAreaNamesView(chosen, bounds, center, here);
  const flying = (seen.key !== chosenKey || seen.bounds === bounds) && (chosen?.kind !== "near-me" || here !== null);
  const mapChipLabel = mapChipLabelFor({
    chosen, chosenInView: chosenNamesView || flying, cityId, center, placeName,
  });

  // A choice names the view once the camera reaches it.
  const placeChosen = chosenNamesView && !flying && chosen.kind !== "near-me";
  const mapPlaceName = placeChosen ? mapChipLabel : placeName;
  const settled = bounds !== null;
  useEffect(() => {
    publishShownPlace(settled ? { name: mapPlaceName, away } : null);
  }, [settled, mapPlaceName, away]);
  useEffect(() => () => publishShownPlace(null), []);

  return {
    mapPlaceName,
    mapChipLabel,
    /** The reader chose the place that names this view. */
    placeChosen,
    readerInView: Boolean(here && bounds && here.lng >= bounds.west && here.lng <= bounds.east &&
      here.lat >= bounds.south && here.lat <= bounds.north),
  };
}
