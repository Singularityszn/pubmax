"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import type { Map as PubMap } from "maplibre-gl";
import { floatingFailure, lazyPanel } from "@/components/map/lazyPanel";
import { Chip } from "@/components/ui/chip";
import { mapAlertReturnArea } from "@/lib/priceAlertIntent";

const dealsFailed = floatingFailure("Couldn't load deals.");
const Deals = lazyPanel(() => import("./DealLayer"), (props, retry) => dealsFailed({ onClose: () => props.close(false) }, retry));
const DealsContext = createContext<{ show: () => void; active: boolean } | null>(null);

export function DealsChip({ mobile = false }: { mobile?: boolean }) {
  const deals = useContext(DealsContext);
  if (!deals) return null;
  const props = { onClick: deals.show, "aria-pressed": deals.active, "aria-haspopup": "dialog" as const };
  return mobile ? <button type="button" className="exploreFilter" {...props}><span>Deals</span></button>
    : <Chip {...props}>Deals</Chip>;
}

export type DealMapFailure = { retry: (() => void) | null };

export function MapDeals({ map, mapFailure, london, search, children }: {
  mapFailure: DealMapFailure | null;
  map: PubMap | null; london: boolean; search: string; children: ReactNode;
}) {
  const [area, setArea] = useState(() => london ? mapAlertReturnArea("/map" + search) : null);
  const [open, setOpen] = useState(Boolean(area));
  const [active, setActive] = useState(false);
  function close(showPins: boolean) {
    setOpen(false);
    setActive(showPins);
    setArea(null);
  }
  return (
    <DealsContext value={{ show: () => setOpen(true), active }}>
      {children}
      {open || active ? <Deals map={mapFailure ? null : map} mapFailure={mapFailure}
        london={london} open={open} active={active} close={close} area={area} /> : null}
    </DealsContext>
  );
}
