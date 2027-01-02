"use client";

import dynamic from "next/dynamic";
import { useEffect, useMemo, useState } from "react";
import { Bell, ChevronRight, Tag, X } from "lucide-react";
import type { Map as PubMap } from "maplibre-gl";
import { PriceAlertOffer } from "@/components/profile/PriceAlertPref";
import StoryDialog from "@/components/social/StoryDialog";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { haversineKm } from "@/lib/haversine";
import { MAP_DATA_REVISION } from "@/lib/mapDataRevision";
import { mapDrinkDeals } from "@/lib/mapDrinkDeals";
import { nearestNightAreaForViewport } from "@/lib/nightAreas";
import { offerSlotKey, offerTimeLabel, type OfferSlot, type PubOffer } from "@/lib/operatorOffers";
import { useListingBoundaryClock } from "@/lib/useListingBoundaryClock";
import { useLiveClock } from "@/lib/useLiveClock";
import { dealHref } from "./dealHref";
import { useDialogEntry } from "@/lib/useDialogEntry";
import type { DealMapFailure } from "./MapDeals";
import "./dealLayer.css";

const PREVIEW_COUNT = 3;
// The dialog must open even when the MapLibre module rejected or never arrived.
const DealMarkers = dynamic(() => import("./DealMarkers"), { ssr: false });

function useMapView(map: PubMap | null) {
  const [view, setView] = useState<{ center: [number, number]; bounds: ReturnType<PubMap["getBounds"]> }>();
  useEffect(() => {
    if (!map) return;
    const read = () => setView({ center: map.getCenter().toArray(), bounds: map.getBounds() });
    read();
    map.on("moveend", read);
    map.on("resize", read);
    return () => { map.off("moveend", read); map.off("resize", read); };
  }, [map]);
  return map ? view : undefined;
}

function DealRow({ deal, now }: { deal: OfferSlot; now: number }) {
  return (
    <a className="mapDealRow" href={dealHref(deal)}>
      <span>
        <strong>{deal.pub.name}</strong>
        <span>{deal.title}</span>
        <small>{deal.startsAt <= now ? `Until ${deal.end === "00:00" ? "midnight" : deal.end}` : offerTimeLabel(deal, now)}</small>
      </span>
      <ChevronRight size={18} aria-hidden="true" />
    </a>
  );
}

function useDealsInView(map: PubMap | null, view: ReturnType<typeof useMapView>, enabled: boolean) {
  const [pubs, setPubs] = useState<PubOffer[] | null>();
  const needsDeals = enabled && pubs === undefined;
  useEffect(() => {
    if (!needsDeals) return;
    const controller = new AbortController();
    void fetch(`/data/offers/timed-drinks.json?v=${encodeURIComponent(MAP_DATA_REVISION)}`, {
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
    }).then(async (response) => {
      const data: unknown = response.ok ? await response.json() : null;
      if (!controller.signal.aborted) setPubs(Array.isArray(data) ? data : null);
    }).catch(() => { if (!controller.signal.aborted) setPubs(null); });
    return () => controller.abort();
  }, [needsDeals]);

  const visible = useMemo(() => {
    if (!map || !view || !pubs) return [];
    const distance = (pub: PubOffer) => haversineKm(view.center, [pub.lng, pub.lat]);
    const { clientWidth, clientHeight } = map.getContainer();
    return pubs.filter((pub) => {
      if (!view.bounds.contains([pub.lng, pub.lat])) return false;
      const { x, y } = map.project([pub.lng, pub.lat]);
      return x >= 0 && x <= clientWidth && y >= 0 && y <= clientHeight;
    }).sort((a, b) => distance(a) - distance(b));
  }, [map, view, pubs]);
  const tick = useLiveClock(60_000)?.getTime() ?? 0;
  const slots = useMemo(() => mapDrinkDeals(visible, tick), [visible, tick]);
  const now = useListingBoundaryClock([...slots.live, ...slots.upcoming].map((slot) => ({
    startsAt: new Date(slot.startsAt).toISOString(), endsAt: new Date(slot.endsAt).toISOString(),
  })), tick);
  const { live, upcoming } = useMemo(() => now === tick ? slots : mapDrinkDeals(visible, now), [now, slots, tick, visible]);
  return {
    live, upcoming, now,
    ready: Boolean(map && view && tick && pubs),
    failed: pubs === null,
    retry: () => setPubs(undefined),
  };
}

export default function DealLayer({ map, mapFailure, london, open, active, close, area }: {
  mapFailure: DealMapFailure | null;
  map: PubMap | null; london: boolean; open: boolean; active: boolean; close: (pins: boolean) => void; area: string | null;
}) {
  const [showAll, setShowAll] = useState(false);
  const [alerts, setAlerts] = useState(Boolean(area));
  const showingAlerts = london && alerts;
  const view = useMapView(map);
  useEffect(() => {
    if (area) {
      const url = new URL(location.href);
      url.searchParams.delete("priceAlert");
      url.searchParams.delete("priceAlertArea");
      history.replaceState(history.state, "", url);
    }
  }, [area]);
  const { live, upcoming, now, ready, failed, retry } = useDealsInView(map, view, !mapFailure && (active || !showingAlerts));
  const nearest = london && view ? nearestNightAreaForViewport("london", view.center) : null;
  const suggestion = nearest && view && haversineKm(view.center, [nearest.centre.lng, nearest.centre.lat]) <= nearest.radiusKm
    ? nearest : null;
  // After the effect above, so the entry under the dialog loses the alert request too.
  const dismiss = useDialogEntry(open, () => { setAlerts(false); close(active); });
  const rows = live.length ? live : upcoming;
  return <>
    {active && map && ready && <DealMarkers map={map} live={live} />}
    {open && <StoryDialog captureEscape label="Drink deals" className="mapDealsDialog" onClose={dismiss}>
      <header>
        <h2>Drink deals</h2>
        <IconButton aria-label="Close deals" variant="ghost" onClick={dismiss}><X size={20} /></IconButton>
      </header>
      {london && <div className="mapDealsChoices">
        <Button variant={alerts ? "ghost" : "secondary"} aria-pressed={!alerts} onClick={() => setAlerts(false)}><Tag size={16} />In view</Button>
        <Button variant={alerts ? "secondary" : "ghost"} aria-pressed={alerts} onClick={() => setAlerts(true)}><Bell size={16} />Pint alerts</Button>
      </div>}
      {showingAlerts ? <PriceAlertOffer venueId={null} venueName="the map" returnArea={area} suggestion={suggestion} />
        : mapFailure ? <>
          <p role="alert">Couldn’t load the map, so deals can’t show.</p>
          {mapFailure.retry
            ? <Button variant="secondary" onClick={mapFailure.retry}>Retry map</Button>
            : <Button variant="secondary" onClick={dismiss}>View nearby pubs</Button>}
        </> : <>
        {failed ? <>
          <p role="alert">Couldn’t load deals.</p>
          <Button variant="secondary" onClick={retry}>Try again</Button>
        </> : !ready ? <p role="status">{map ? "Checking deals…" : "Loading map…"}</p> : <>
          <h3 aria-live="polite">{live.length ? `${live.length} live ${live.length === 1 ? "deal" : "deals"} in view` : "No live deals in view"}</h3>
          {live.length === 0 && <p>{upcoming.length ? "Coming up nearby" : "Move the map or zoom out."}</p>}
          {rows.slice(0, showAll ? rows.length : PREVIEW_COUNT).map((deal) =>
            <DealRow key={deal.pub.venueId + offerSlotKey(deal)} deal={deal} now={now} />)}
          {rows.length > PREVIEW_COUNT && <Button variant="ghost" onClick={() => setShowAll(!showAll)}>
            {showAll ? "Show fewer deals" : `See all ${rows.length} deals`}
          </Button>}
          {rows.length > 0 && <p>Zoom in for more deals.</p>}
        </>}
        {(active || ready) && <Button variant={active ? "secondary" : "primary"} onClick={() => close(!active)}>
          {active ? "Hide deal markers" : "Show live deals on map"}
        </Button>}
      </>}
    </StoryDialog>}
  </>;
}
