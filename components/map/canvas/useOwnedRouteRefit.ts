import { useEffect, type RefObject } from "react";
import type * as maplibregl from "maplibre-gl";

/** The reserve exploreMapDock.css keeps until the dock has measured itself. */
const DOCK_RESERVE_PX = 120;

/** The height the phone's foot controls and a crawl's bar publish on the map stage. */
export function phoneFootHeight(): number {
  const style = document.querySelector<HTMLElement>(".mapStage")?.style;
  const dock = Number.parseFloat(style?.getPropertyValue("--explore-dock-height") ?? "");
  if (!dock) return DOCK_RESERVE_PX;
  return dock + (Number.parseFloat(style?.getPropertyValue("--route-chip-height") ?? "") || 0);
}

/**
 * Frames a route again while the map still owns its camera: when the map
 * changes size, and when a note lifts the phone's foot controls over a stop.
 */
export function useOwnedRouteRefit({ mapRef, mapReady, selectedIdRef, fitOwnedRoute }: {
  mapRef: RefObject<maplibregl.Map | null>;
  mapReady: boolean;
  selectedIdRef: RefObject<string>;
  fitOwnedRoute: () => void;
}) {
  useEffect(() => {
    const map = mapRef.current;
    if (!mapReady || !map) return;
    const container = map.getContainer();
    let width = container.clientWidth;
    let height = container.clientHeight;
    let dock = phoneFootHeight();
    const refit = () => {
      const lifted = phoneFootHeight() > dock;
      dock = phoneFootHeight();
      if (!lifted && width === container.clientWidth && height === container.clientHeight) return;
      width = container.clientWidth;
      height = container.clientHeight;
      if (!selectedIdRef.current) fitOwnedRoute();
    };
    map.on("resize", refit);
    const stage = container.closest(".mapStage");
    const observer = stage && typeof MutationObserver !== "undefined" ? new MutationObserver(refit) : null;
    if (stage) observer?.observe(stage, { attributes: true, attributeFilter: ["style"] });
    return () => { map.off("resize", refit); observer?.disconnect(); };
  }, [mapRef, mapReady, selectedIdRef, fitOwnedRoute]);
}
