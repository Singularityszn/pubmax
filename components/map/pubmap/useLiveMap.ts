"use client";

import { useEffect, useState } from "react";
import { shouldWarmMapIntent } from "@/lib/mapWarmup";
import { loadVenueInspector } from "../loadVenueInspector";
import { DEFAULT_CITY_ID } from "@/lib/cities";
import { useMapSession, type MapEntry } from "./useMapSession";
import { useMapPriceInputs } from "./useMapPriceInputs";
import { useMapViewportData } from "./useMapViewportData";
import { useLiveMapPins } from "./useLiveMapPins";

export function useLiveMap(entry: MapEntry) {
  const { zonePintIndex } = entry;
  const cityId = entry.cityId ?? DEFAULT_CITY_ID;
  const session = useMapSession(cityId, entry);
  const filters = useMapPriceInputs(cityId, session);
  const independent = session.isLondon && !session.arrivalSearch && !session.ukPlaceArrival &&
    !session.ukNationalBrowse && !session.restoredMobileSession && !session.mapResumeSeed &&
    !session.explicitArrivalIntent;
  const deferApp = independent && session.mobileViewport;
  const [controlsSettled, setControlsSettled] = useState(false);
  const [panelSettled, setPanelSettled] = useState(false);
  const [changedView, setChangedView] = useState(false);
  // Let the two scripts needed for a tap start ahead of the neighbour and
  // overlay reads. A pan, failure or the original ceiling ends the hold.
  const waiting = deferApp && !changedView && !session.venueIndexFailed &&
    (!controlsSettled || !panelSettled);
  const map = session.liveMap;
  useEffect(() => {
    if (!waiting || !map) return;
    // Tapping a pin interrupts the arrival turn and starts a selection flight.
    // Only a reader-driven move needs the next area before the panel opens.
    const move = (event: { originalEvent?: unknown }) => {
      if (event.originalEvent) setChangedView(true);
    };
    map.on("movestart", move);
    return () => { map.off("movestart", move); };
  }, [map, waiting]);

  const viewport = useMapViewportData(cityId, session, filters, waiting);
  const pins = useLiveMapPins(cityId, zonePintIndex, session, filters, viewport);
  useEffect(() => {
    if (!session.pinsRevealed || panelSettled) return;
    const panel = shouldWarmMapIntent(navigator) ? loadVenueInspector() : Promise.resolve();
    const release = () => setPanelSettled(true);
    void panel.then(release, release);
  }, [session.pinsRevealed, panelSettled]);

  return { cityId, session, filters, viewport, pins, independent, deferApp, setControlsSettled };
}

export type LiveMapModel = ReturnType<typeof useLiveMap>;
