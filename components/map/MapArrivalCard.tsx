"use client";

import { useContext, useEffect, useId, useRef } from "react";
import { ICON_SIZE } from "@/lib/iconScale";
import { LocateFixed, X } from "lucide-react";

import {
  dismissMapFirstVisitArrival,
  setMapFirstVisitArrivalCardVisible,
} from "@/lib/mapFirstVisitArrival";
import { requestFirstRunTour } from "@/lib/firstRunTourRequest";
import { suppressMapFirstVisitPrompts } from "@/lib/mapFirstVisitArrivalGate";
import { buttonVariants } from "@/components/ui/button";
import { useDismissOnEscape } from "@/lib/useDismissOnEscape";
import UkPriceTotalsLine from "@/components/UkPriceTotalsLine";
import { UkPriceTotalsContext } from "./mapPricesReadContext";
import { useMapArrivalBerth } from "./useMapArrivalBerth";

import "./mapArrivalCard.css";

// The phone credit and desktop zoom controls sit clear of the measured card.
const DOCKED_BERTH = {
  property: "--map-arrival-occupied-height",
  media: "all",
  host: (node: HTMLElement) => node.closest<HTMLElement>(".appShell"),
  measure: (node: HTMLElement) => node.getBoundingClientRect().height,
};

/** A first visit leaves the map live. A gesture or pin tap also dismisses the card. */
export default function MapArrivalCard({
  onUseLocation,
  onChooseArea,
}: {
  onUseLocation: () => void;
  onChooseArea: () => void;
}) {
  const cardRef = useRef<HTMLElement | null>(null);
  const leadId = useId();
  const priceTotals = useContext(UkPriceTotalsContext);

  useEffect(() => {
    suppressMapFirstVisitPrompts();
    setMapFirstVisitArrivalCardVisible(true, "welcome");
    return () => setMapFirstVisitArrivalCardVisible(false);
  }, []);

  useMapArrivalBerth(cardRef, DOCKED_BERTH);

  // A live region announces a CHANGE to content already on screen. This strip
  // arrives whole, with its actions on it, so it is a labelled landmark that
  // takes focus once instead. It only takes focus nobody else holds: it lands
  // a second or two after paint, and pulling a caret out of a field somebody
  // is already typing in would be worse than saying nothing.
  useEffect(() => {
    const active = document.activeElement;
    if (active && active !== document.body) return;
    cardRef.current?.focus();
  }, []);

  const dismiss = () => {
    dismissMapFirstVisitArrival(undefined, Date.now(), true);
  };

  useDismissOnEscape(true, dismiss, cardRef, false, false, true);

  return (
    <aside
      ref={cardRef}
      className="mapArrivalCard"
      aria-label="First visit"
      aria-describedby={leadId}
      tabIndex={-1}
    >
      <div className="mapArrivalCardSay">
        <h2 className="mapArrivalCardTitle">Where to?</h2>
        <UkPriceTotalsLine totals={priceTotals} className="mapArrivalCardTip" />
        <p className="mapArrivalCardTip">Tap a price to see the pub and plan a night.</p>
        {/* The visible half of a pair with the iOS purpose string. See
            docs/proof/mobile-app-design/STORE_READINESS.md. */}
        <p id={leadId} className="mapArrivalCardLead">
          Location is used only while the map is open.
        </p>
      </div>
      <div className="mapArrivalCardActions">
        <button
          type="button"
          className={buttonVariants({ variant: "primary" })}
          data-primary-action=""
          onClick={() => {
            dismiss();
            onUseLocation();
          }}
        >
          <LocateFixed size={16} aria-hidden="true" /> Use my location
        </button>
        <button
          type="button"
          className={`${buttonVariants({ variant: "secondary" })} mapArrivalCardChooseArea`}
          onClick={() => {
            dismiss();
            onChooseArea();
          }}
        >
          Choose an area
        </button>
      </div>
      <button
        type="button"
        className={buttonVariants({ variant: "ghost" })}
        onClick={() => {
          dismiss();
          requestFirstRunTour();
        }}
      >
        How it works
      </button>
      <button
        type="button"
        className="mapArrivalCardClose"
        aria-label="Close"
        onClick={dismiss}
      >
        <X size={ICON_SIZE.control} aria-hidden="true" />
      </button>
    </aside>
  );
}
