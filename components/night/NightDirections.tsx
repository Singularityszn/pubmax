"use client";

import { Navigation, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";

import NightWaysThere from "@/components/night/NightWaysThere";
import { Button } from "@/components/ui/button";
import { trackEvent } from "@/lib/analytics";
import { CITIES, pointInCityBounds } from "@/lib/cities";
import { ICON_SIZE } from "@/lib/iconScale";
import { endNightDirections, legKeyFor, openNightDirections, readNightDirections, subscribeLegRouteOnMap } from "@/lib/legRouteOnMap";
import { nativePlatform } from "@/lib/nativePlatform";
import type { PlanStopDTO } from "@/lib/plan";
import { venueDirectionsUrl } from "@/lib/venueJourney";
import { venueMapUrl } from "@/lib/venueMapUrl";

type Point = { lat: number; lng: number };

const inLondon = (point: Point | null): point is Point =>
  point !== null && pointInCityBounds(point.lat, point.lng, CITIES.london);

/** TfL plans London, so our map shows the way there. Anywhere else, a maps app does. */
export function DirectionsButton({ from, fromPoint, to, toPoint, departAt }: {
  /** Null before the first check-in. A maps app then starts where the phone is. */
  from: PlanStopDTO | null;
  fromPoint: Point | null;
  to: PlanStopDTO;
  toPoint: Point | null;
  departAt: string;
}) {
  const router = useRouter();
  const [noSignal, setNoSignal] = useState(false);
  const label = `Directions to ${to.venueName}`;
  const words = <><Navigation size={ICON_SIZE.control} aria-hidden="true" /> Directions</>;
  const opened = () => trackEvent("night_directions_opened");

  if (!toPoint) {
    return <Button asChild size="large" shape="pill">
      <Link<string> prefetch={false} href={venueMapUrl(to.venueId)} aria-label={label} onClick={opened}>{words}</Link>
    </Button>;
  }
  const away = venueDirectionsUrl(toPoint, null, { mode: "walking", platform: nativePlatform() });
  // Without signal our map cannot open, and a maps app may hold the area.
  if (noSignal || !from || !inLondon(fromPoint) || !inLondon(toPoint)) {
    return <>
      <Button asChild size="large" shape="pill">
        <a href={away} target="_blank" rel="noreferrer" aria-label={`${label}, opens a maps app`} onClick={noSignal ? undefined : opened}>{words}</a>
      </Button>
      {noSignal ? <p className="nightCard__nextNote" role="status">No signal. Tap again to open your maps app.</p> : null}
    </>;
  }
  return <Button type="button" size="large" shape="pill" aria-label={label} onClick={() => {
    opened();
    if (navigator.onLine === false) {
      setNoSignal(true);
      return;
    }
    openNightDirections({
      legKey: legKeyFor(from.venueId, to.venueId), venueName: to.venueName, from: fromPoint, to: toPoint, departAt,
    });
    router.push("/map");
  }}>{words}</Button>;
}

/** On the map: the ways to the next pub, over the route it draws. */
/** `children` take its place while no directions are open. */
export function NightDirectionsPanel({ children }: { children: ReactNode }) {
  const leg = useSyncExternalStore(subscribeLegRouteOnMap, readNightDirections, () => null);
  const title = useRef<HTMLHeadingElement>(null);
  const legKey = leg?.legKey;
  useEffect(() => {
    if (legKey) title.current?.focus({ preventScroll: true });
  }, [legKey]);
  if (!leg) return children;
  const close = () => {
    endNightDirections();
    document.querySelector<HTMLElement>(".maplibregl-canvas")?.focus({ preventScroll: true });
  };
  return <section className="nightCard nightDirections" aria-label={`Directions to ${leg.venueName}`}
    onKeyDown={(event) => { if (event.key === "Escape") close(); }}>
    <div className="nightDirections__head">
      <h2 ref={title} tabIndex={-1} className="nightDirections__title">{leg.venueName}</h2>
      <button type="button" className="nightCard__close" aria-label="Close directions" onClick={close}>
        <X size={ICON_SIZE.control} aria-hidden="true" />
      </button>
    </div>
    <NightWaysThere key={leg.legKey} leg={leg} />
  </section>;
}
