"use client";

import { useContext, useEffect, useState } from "react";
import MapLoadingSkeleton from "@/components/map/MapLoadingSkeleton";
import { MapPricesReadContext } from "@/components/map/mapPricesReadContext";
import { waitForFairPintRelease } from "@/components/map/fairpint/FairPintBridge";
import { ControlsFailure, MapAppSlot } from "./MapAppSlot";
import { LiveMapFrame } from "./LiveMapFrame";
import { useLiveMap, type LiveMapModel } from "./useLiveMap";
import type { MapEntry } from "./useMapSession";
import "@/components/map/mapSplitList.css";
import "@/components/map/mapToolbar.css";
import "./openingControls.css";

type App = typeof import("@/components/PubMap").default;

function LoadControls({ model, ready }: { model: LiveMapModel; ready: boolean }) {
  const [Application, setApplication] = useState<App | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!ready || Application) return;
    let cancelled = false;
    void import("@/components/PubMap").then(async (module) => {
      if (cancelled) return;
      await waitForFairPintRelease();
      if (!cancelled) setApplication(() => module.default);
    }).catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, [Application, ready, attempt]);

  if (Application) return <Application model={model} />;
  if (!failed) return null;
  return <ControlsFailure retry={attempt ? undefined : () => { setFailed(false); setAttempt(1); }} />;
}

// A shared link or a saved view can require a specific price lens, query fit,
// UK lookup or route on the first frame. Resolve those with the app present.
export default function LiveMap(entry: MapEntry) {
  const model = useLiveMap(entry);
  const { session, viewport } = model;
  const prices = useContext(MapPricesReadContext);
  const independent = session.isLondon && !session.arrivalSearch && !session.ukPlaceArrival &&
    !session.ukNationalBrowse && !session.restoredMobileSession && !session.mapResumeSeed &&
    !session.explicitArrivalIntent;
  const ready = !independent || !session.mobileViewport || session.pinsRevealed ||
    session.mapCanvasErrored || viewport.mapCanvasUnavailable || viewport.mapRecoverySlow ||
    session.venueIndexFailed || session.mapCameraTouched;
  return (
    <MapAppSlot opening={independent
      ? <LiveMapFrame model={model} />
      : <MapLoadingSkeleton cityDisplayName={session.mapDisplayName} pricesReadLine={prices} />
    }>
      <LoadControls model={model} ready={ready} />
    </MapAppSlot>
  );
}
