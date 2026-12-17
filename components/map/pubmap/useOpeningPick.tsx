"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { useLiveAccountGeneration } from "@/components/auth/useLiveAccountGeneration";
import { dismissMapFirstVisitArrivalOnMapUse } from "@/lib/mapFirstVisitArrival";
import { splitListShown } from "@/lib/mapSplitListFocus";
import type { UkBasePub } from "@/lib/ukBasePubs";
import type { LiveMapModel } from "./useLiveMap";
import type { MapAppView } from "./LiveMapFrame";

type Pick = {
  id: string;
  price?: string | null;
  base?: UkBasePub;
  open: boolean;
  generation: number;
};

const emptyRoute: MapAppView["controls"]["route"] = [];
const restaurants: MapAppView["controls"]["londonRestaurants"] = [];

// A pin can be tapped before the app can present a sheet. Keep its identity
// and clicked price, never a closure from a previous controller or account.
export function useOpeningPick(model: LiveMapModel, application?: MapAppView) {
  const { mobileViewport, railViewport, mapCanvasErrored } = model.session;
  const generation = useLiveAccountGeneration();
  const [pending, setPending] = useState<Pick | null>(null);
  const pick = pending?.generation === generation ? pending : null;
  const delivered = useRef<Pick | null>(null);
  const clear = () => setPending(null);

  useEffect(() => {
    if (!pick) return;
    window.addEventListener("popstate", clear);
    return () => window.removeEventListener("popstate", clear);
  }, [pick]);

  useLayoutEffect(() => {
    if (!pick || !application || delivered.current === pick) return;
    delivered.current = pick;
    if (pick.base) application.controls.onUkBasePubClick?.(pick.base, !pick.open);
    else if (pick.open) application.openVenue(pick.id);
    else application.controls.onVenueClick(pick.id, pick.price);
    setPending(null);
  }, [application, pick]);

  function choose(id: string, open: boolean, price?: string | null, base?: UkBasePub) {
    dismissMapFirstVisitArrivalOnMapUse();
    setPending({ id, price, base, open, generation });
  }

  const selected = pick && (pick.base ?? model.pins.venueById.get(pick.id));
  const split = splitListShown(railViewport, mapCanvasErrored, model.viewport.mapCanvasUnavailable);
  const opening: MapAppView = {
    className: "appShell dark",
    walkOpen: false,
    navigation: null,
    list: split ? <section className="mapSplitList" aria-busy="true" aria-label="Pubs in this view" /> : null,
    notice: null,
    panels: null,
    mapLayers: null,
    controls: {
      route: emptyRoute,
      londonRestaurants: restaurants,
      onVenueClick: (id, price) => choose(id, !mobileViewport || price === undefined, price),
      onUkBasePubClick: (pub, pin) => choose(pub.id, !mobileViewport || !pin, undefined, pub),
      onRouteStopClick: (id) => choose(id, true),
      onUserCameraMove: clear,
    },
    openVenue: (id) => choose(id, true),
    overlays: pick && selected ? (
      <aside className="openingMapSelection" aria-label="Selected pub" data-venue-id={pick.id}>
        {pick.open ? (
          <a className="explorePinOpen" href={`/pubs/${encodeURIComponent(pick.id)}`}>
            <strong>{selected.name}</strong>
            {pick.price ? <span className="explorePinPrice">{pick.price}</span> : null}
            <span>Open pub page</span>
          </a>
        ) : (
          <button className="explorePinOpen" onClick={() => setPending({ ...pick, open: true })}>
            <strong>{selected.name}</strong>
            {pick.price ? <span className="explorePinPrice">{pick.price}</span> : null}
          </button>
        )}
        <button className="explorePinClose" onClick={clear} aria-label="Dismiss selected pub">
          <X size={16} aria-hidden="true" />
        </button>
      </aside>
    ) : null,
  };
  return application ?? opening;
}
