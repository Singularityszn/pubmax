"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type * as maplibregl from "maplibre-gl";
import { Footprints, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { releaseOpeningFrame } from "@/components/map/canvas/openingFrame";
import type { CrewFocus } from "@/components/map/liveOverlays/CrewMapPicker";
import { useScreenWakeLock } from "@/components/night/useScreenWakeLock";
import { formatDistance } from "@/lib/formatDistance";
import { endLiveWalk, type WalkTarget } from "@/lib/liveWalk";
import type { LiveWalkView } from "@/lib/liveWalkMachine";
import { trackLiveWalk } from "@/lib/liveWalkTracker";
import { latchMapReaderLocationWatch } from "@/lib/mapReaderPosition";
import { nativePlatform } from "@/lib/nativePlatform";
import { legMinutes } from "@/lib/routeLegs";
import { venueDirectionsUrl } from "@/lib/venueJourney";
import { WALK_ROUTE_PART_MISSING, type LngLat } from "@/lib/walkRoute";
import { drawLiveWalk, removeLiveWalk, type LiveWalkPath } from "./liveWalkLayer";
import "./liveWalk.css";

const distance = (metres: number) => formatDistance(metres, {
  roundToMetres: 10,
  metres: (rounded) => `${Math.max(10, rounded)} m`,
  kilometres: (km) => `${km.toFixed(1)} km`,
});

const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

function words(view: LiveWalkView, name: string): { title: string; line: string | null } {
  switch (view.status) {
    case "finding": return { title: "Finding you", line: `Then we'll walk you to ${name}.` };
    case "lost": return { title: "Can't find you yet", line: "It gets easier outdoors." };
    case "refused": return { title: "Location is off", line: "Allow it for this site in your settings, or use Maps." };
    case "far": return { title: `${name} is ${distance(view.km * 1000)} away`, line: "That's a trek. Maps has the trains and buses." };
    case "arrived": return { title: `You're at ${name}`, line: "Mine's a pint." };
    case "walking": return {
      title: `${view.estimate ? "About " : view.apart ? "~" : ""}${Math.max(1, legMinutes(view.metresLeft / 1000))} min · ${view.apart ? "~" : ""}${distance(view.metresLeft)}`,
      line: view.estimate ? `Straight line. No walking route to ${name} yet.`
        : view.next ? `In ${distance(view.next.metres)}, ${lowerFirst(view.next.text)}` : `Keep going to ${name}`,
    };
  }
}

/** The walk to one pub: the line on the map, the next turn, and the way out. */
export default function LiveWalk({ map, target, onFocus }: {
  map: maplibregl.Map; target: WalkTarget; onFocus?: CrewFocus;
}) {
  const [view, setView] = useState<LiveWalkView>({ status: "finding" });
  // With no street path there is no line: a straight one would cross buildings.
  const path = view.status === "walking" && !view.estimate ? view : null;
  const ahead = view.status === "walking" ? view.ahead : null;
  const card = useRef<HTMLDivElement>(null);
  const framed = useRef(false);
  const latest = useRef<LiveWalkPath | null>(null);
  useScreenWakeLock(view.status === "walking");

  useEffect(() => trackLiveWalk(target, (next) => {
    if (next.status === "walking") latchMapReaderLocationWatch();
    setView(next);
  }), [target]);

  const frame = useCallback((points: readonly LngLat[]) => {
    if (!onFocus || points.length === 0) return;
    // cameraForBounds adds the map's own padding to ours, and a phone still holds the opening's.
    releaseOpeningFrame(map);
    const lngs = points.map(([lng]) => lng);
    const lats = points.map(([, lat]) => lat);
    const stage = map.getContainer().getBoundingClientRect();
    const foot = card.current?.getBoundingClientRect();
    const camera = map.cameraForBounds(
      [[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]],
      { padding: { top: 150, right: 48, left: 48, bottom: foot ? Math.max(48, stage.bottom - foot.top + 40) : 48 }, maxZoom: 17, bearing: map.getBearing() },
    );
    if (!camera?.center || camera.zoom === undefined) return;
    const center = camera.center as maplibregl.LngLat;
    onFocus({ center: [center.lng, center.lat], zoom: camera.zoom });
  }, [map, onFocus]);

  useEffect(() => {
    latest.current = path;
    drawLiveWalk(map, path, [target.longitude, target.latitude]);
    if (ahead && !framed.current) {
      framed.current = true;
      frame(ahead);
    }
  }, [map, path, ahead, frame, target]);

  // A theme or basemap swap drops every layer, so the walk is drawn again.
  useEffect(() => {
    const redraw = () => drawLiveWalk(map, latest.current, [target.longitude, target.latitude]);
    map.on("style.load", redraw);
    return () => {
      map.off("style.load", redraw);
      removeLiveWalk(map);
    };
  }, [map, target]);

  // The map credit stands above the card.
  useLayoutEffect(() => {
    const node = card.current;
    const stage = node?.closest<HTMLElement>(".mapStage");
    if (!node || !stage || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => stage.style.setProperty("--live-walk-height", `${Math.ceil(node.offsetHeight)}px`));
    observer.observe(node);
    return () => {
      observer.disconnect();
      stage.style.removeProperty("--live-walk-height");
    };
  }, []);

  const { title, line } = words(view, target.name);
  const missing = view.status === "walking" && view.apart ? WALK_ROUTE_PART_MISSING : null;
  const maps = view.status !== "arrived" && view.status !== "finding";
  return (
    <div className="liveWalk" ref={card} role="group" aria-label={`Walking to ${target.name}`} data-walk={view.status} data-focus-trap-exempt="">
      <Footprints size={20} aria-hidden="true" />
      <div className="liveWalkWords">
        <strong>{title}</strong>
        {line ? <span>{line}</span> : null}
        {missing ? <span>{missing}</span> : null}
      </div>
      <button type="button" className="liveWalkEnd" aria-label="End walk" onClick={endLiveWalk}>
        <X size={20} aria-hidden="true" />
      </button>
      {/* The distance ticks with every step, so only a change of state is announced. */}
      <span className="sr-only" role="status">{view.status === "walking" ? `Walking to ${target.name}${missing ? `. ${missing}` : ""}` : `${title}. ${line ?? ""}`}</span>
      {maps ? (
        <div className="liveWalkActions">
          {path ? <Button type="button" variant="secondary" shape="pill" onClick={() => frame(path.ahead)}>Show the walk</Button> : null}
          <Button asChild variant="secondary" shape="pill">
            <a href={venueDirectionsUrl({ lat: target.latitude, lng: target.longitude }, null, {
              mode: view.status === "far" ? "transit" : "walking", platform: nativePlatform(),
            })} target="_blank" rel="noopener noreferrer">Open in Maps</a>
          </Button>
        </div>
      ) : null}
    </div>
  );
}
