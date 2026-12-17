"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { useLiveAccountGeneration } from "@/components/auth/useLiveAccountGeneration";
import { MapRecoveryRows } from "@/components/map/MapRecovery";
import type { Landmark } from "@/lib/landmarks";
import { dismissMapFirstVisitArrivalOnMapUse } from "@/lib/mapFirstVisitArrival";
import { splitListShown } from "@/lib/mapSplitListFocus";
import type { UkBasePub } from "@/lib/ukBasePubs";
import type { LiveMapModel } from "./useLiveMap";
import type { MapAppView } from "./LiveMapFrame";

type PubPick = {
  id: string;
  price?: string | null;
  base?: UkBasePub;
  open: boolean;
  generation: number;
};
type Pick = PubPick | { landmark: Landmark; generation: number };

const emptyRoute: MapAppView["controls"]["route"] = [];
const restaurants: MapAppView["controls"]["londonRestaurants"] = [];

function OpeningCard({ model, pick, open, close }: {
  model: LiveMapModel;
  pick: PubPick;
  open: () => void;
  close: () => void;
}) {
  const venue = model.pins.venueById.get(pick.id);
  const name = pick.base?.name ?? venue?.name;
  if (!name) return null;
  const area = pick.base?.address || venue?.locality || venue?.primaryBorough;
  const label = (
    <>
      <span><strong>{name}</strong>{area ? <small>{area}</small> : null}</span>
      {pick.price ? <span className="explorePinPrice">{pick.price}</span> : null}
    </>
  );
  return (
    <aside className="openingMapSelection" aria-label="Selected pub" data-venue-id={pick.id}>
      {pick.open ? (
        <a className="explorePinOpen" href={`/pubs/${encodeURIComponent(pick.id)}`}>
          {label}<span>Open pub page</span>
        </a>
      ) : (
        <button type="button" className="explorePinOpen" onClick={open}>{label}</button>
      )}
      <button type="button" className="explorePinClose" onClick={close} aria-label="Dismiss selected pub">
        <X size={20} aria-hidden="true" />
      </button>
    </aside>
  );
}

// A pin can be tapped before the app can present a sheet. Keep its identity
// and clicked price, never a closure from a previous controller or account.
export function useOpeningPick(model: LiveMapModel, application?: MapAppView) {
  const { mobileViewport, railViewport, mapCanvasErrored } = model.session;
  const generation = useLiveAccountGeneration();
  const [pending, setPending] = useState<Pick | null>(null);
  const pick = pending?.generation === generation ? pending : null;
  const delivered = useRef<Pick | null>(null);
  const clear = useCallback(() => setPending(null), []);

  useEffect(() => {
    if (!pick) return;
    window.addEventListener("popstate", clear);
    return () => window.removeEventListener("popstate", clear);
  }, [clear, pick]);

  useLayoutEffect(() => {
    if (!pick || !application || delivered.current === pick) return;
    delivered.current = pick;
    if ("landmark" in pick) application.controls.onLandmarkSelect?.(pick.landmark);
    else if (pick.base) application.controls.onUkBasePubClick?.(pick.base, !pick.open);
    else if (pick.open) application.openVenue(pick.id);
    else application.controls.onVenueClick(pick.id, pick.price);
    clear();
  }, [application, clear, pick]);

  if (application) return application;

  function choose(id: string, open: boolean, price?: string | null, base?: UkBasePub) {
    dismissMapFirstVisitArrivalOnMapUse();
    setPending({ id, price, base, open, generation });
  }

  const split = splitListShown(railViewport, mapCanvasErrored, model.viewport.mapCanvasUnavailable);
  const showRows = model.session.pinsRevealed && !model.viewport.mapCanvasUnavailable && !mapCanvasErrored;
  const opening: MapAppView = {
    className: "appShell dark",
    walkOpen: false,
    navigation: null,
    list: split ? (
      <section className="mapSplitList openingMapList" aria-label="Pubs in this view">
        {showRows ? <MapRecoveryRows /> : null}
      </section>
    ) : null,
    notice: null,
    panels: null,
    mapLayers: null,
    controls: {
      route: emptyRoute,
      londonRestaurants: restaurants,
      onVenueClick: (id, price) => choose(id, !mobileViewport || price === undefined, price),
      onUkBasePubClick: (pub, pin) => choose(pub.id, !mobileViewport || !pin, undefined, pub),
      onLandmarkSelect: (landmark) => setPending(landmark ? { landmark, generation } : null),
      onRouteStopClick: (id) => choose(id, true),
      onUserCameraMove: clear,
    },
    openVenue: (id) => choose(id, true),
    overlays: pick && "id" in pick ? (
      <OpeningCard model={model} pick={pick} open={() => setPending({ ...pick, open: true })} close={clear} />
    ) : !split && showRows ? (
      <details className="openingMapList">
        <summary>Find pubs</summary>
        <MapRecoveryRows />
      </details>
    ) : null,
  };
  return opening;
}
