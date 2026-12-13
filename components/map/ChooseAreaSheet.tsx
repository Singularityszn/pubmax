"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { LocateFixed, X } from "lucide-react";

import { clearMapChosenArea } from "@/lib/mapChosenArea";
import { useDestinationIntent } from "./useDestinationIntent";
import Kicker from "@/components/ui/kicker";
import SheetStepProgress, { type SheetStep } from "@/components/ui/sheetStepProgress";
import { CHOOSE_AREA_OPENING_HEADING, MAP_SHEET_TITLES } from "@/lib/mobileShell";
import { useDismissOnEscape } from "@/lib/useDismissOnEscape";
import { isMapPostcodeQuery } from "@/lib/mapSearchRecovery";
import { holdMapAreaPickerPrompts } from "@/lib/mapFirstVisitArrivalGate";

import { CITIES, type CityId } from "@/lib/cities";
import type { Locality } from "@/lib/localities";
import {
  filterChooseAreaNeighbourhoods,
  londonNeighbourhoodRows,
  otherCityRows,
  type ChooseAreaNeighbourhood,
} from "@/lib/mapAreaPicker";
import type { Venue } from "@/lib/venues";
import type { MapChosenNamedPlace } from "@/lib/mapChosenArea";
import type { DrinkCategory } from "@/lib/drinks";
import type { SavedDrink } from "@/lib/savedDrinkPreference";

const SavedMapChoices = dynamic(() => import("./SavedMapChoices"), { ssr: false });

import "./chooseAreaSheet.css";

/** Opening flow: arrival ask, area pick, live map (this sheet is step 2 of 3). */
const OPENING_STEPS: readonly SheetStep[] = [
  { label: "Start", state: "settled" },
  { label: "Area", state: "current" },
  { label: "Map", state: "upcoming" },
];

export type ChooseAreaPick =
  | { kind: "near-me" }
  | { kind: "saved-area"; area: MapChosenNamedPlace }
  | { kind: "night-area"; row: ChooseAreaNeighbourhood }
  | { kind: "city"; cityId: CityId; name: string };

type ChooseAreaSheetProps = {
  cityId: CityId;
  venues: readonly Venue[];
  localities?: readonly Locality[];
  /** Areas whose shards have all landed, so their pub count is the whole truth. */
  completeCountSlugs?: ReadonlySet<string> | null;
  locationNote?: string | null;
  locationBusy?: boolean;
  /** True only when the arrival card opened this sheet as the opening flow's area step. */
  showOpeningProgress?: boolean;
  onPick: (pick: ChooseAreaPick) => void;
  drinkLane?: DrinkCategory;
  noAlcoholView?: boolean;
  onShowDrink?: (saved: SavedDrink) => void;
};

function pubCountLabel(count: number): string {
  if (count === 1) return "1 pub";
  return `${count} pubs`;
}

export default function ChooseAreaSheet({
  cityId,
  venues,
  localities = [],
  completeCountSlugs = null,
  locationNote,
  locationBusy = false,
  showOpeningProgress = false,
  onPick,
  drinkLane,
  noAlcoholView = false,
  onShowDrink,
}: ChooseAreaSheetProps) {
  useEffect(() => holdMapAreaPickerPrompts(), []);
  const destination = useDestinationIntent();
  const [query, setQuery] = useState("");
  const neighbourhoods = useMemo(
    () => londonNeighbourhoodRows(venues, cityId, completeCountSlugs),
    [cityId, completeCountSlugs, venues],
  );
  const filtered = useMemo(
    () => filterChooseAreaNeighbourhoods(neighbourhoods, query, localities),
    [localities, neighbourhoods, query],
  );
  const cities = useMemo(() => otherCityRows(cityId), [cityId]);
  const searchExample = neighbourhoods[0]?.name;

  return (
    <div className="chooseAreaSheet">
      {showOpeningProgress ? (
        <SheetStepProgress steps={OPENING_STEPS} label="Opening progress" variant="map" />
      ) : null}
      {destination ? <button type="button" className="chooseAreaRow" onClick={() => clearMapChosenArea()}>Clear destination</button> : null}
      <SavedMapChoices cityId={cityId} drinkLane={drinkLane} noAlcoholView={noAlcoholView} onShowDrink={onShowDrink} onPick={onPick} />
      <div className="chooseAreaSearch">
        <label htmlFor="choose-area-search">Search areas</label>
        <input
          id="choose-area-search"
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={searchExample ? `${searchExample}…` : undefined}
          autoComplete="off"
        />
      </div>
      {query.trim() && filtered.length === 0 ? (
        <div className="chooseAreaNote" role="status">
          <p>{isMapPostcodeQuery(query)
            ? "Postcode lookup is not available here. Search for a nearby named area, or choose an area below."
            : "No matching area in this list. Try a nearby area or choose from all areas."}</p>
          <button type="button" className="chooseAreaRow" onClick={() => setQuery("")}>Show all areas</button>
        </div>
      ) : null}
      {locationNote ? <p className="chooseAreaNote">{locationNote}</p> : null}
      <section aria-labelledby="choose-area-city">
        <h3 id="choose-area-city" className="chooseAreaSectionTitle">
          {CITIES[cityId].displayName}
        </h3>
        <ul className="chooseAreaList">
          <li>
            <button
              type="button"
              className="chooseAreaRow"
              disabled={locationBusy}
              onClick={() => onPick({ kind: "near-me" })}
            >
              <span className="chooseAreaRowName">
                <LocateFixed size={16} aria-hidden="true" />{" "}
                {locationBusy ? "Locating" : "Near me"}
              </span>
            </button>
          </li>
          {filtered.map((row) => (
            <li key={row.slug}>
              <button
                type="button"
                className="chooseAreaRow"
                onClick={() => onPick({ kind: "night-area", row })}
              >
                <span className="chooseAreaRowName">{row.name}</span>
                {row.pubCount !== null && row.pubCount > 0 ? (
                  <span className="chooseAreaRowMeta">{pubCountLabel(row.pubCount)}</span>
                ) : null}
              </button>
            </li>
          ))}
        </ul>
      </section>
      {cities.length > 0 ? (
        <section aria-labelledby="choose-area-cities">
          <h3 id="choose-area-cities" className="chooseAreaSectionTitle">
            Other cities
          </h3>
          <ul className="chooseAreaList">
            {cities.map((city) => (
              <li key={city.cityId}>
                <button
                  type="button"
                  className="chooseAreaRow"
                  onClick={() =>
                    onPick({ kind: "city", cityId: city.cityId, name: city.name })
                  }
                >
                  <span className="chooseAreaRowName">{city.name}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

const FOCUSABLE = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(", ");

/**
 * The desktop shape of the same picker. It is a centred modal over a scrim
 * rather than a panel anchored to a visible trigger, so it owes more than the
 * outside dismiss it shipped with: Escape (lib/useDismissOnEscape.ts), focus
 * moved in on open and handed back on close, a named Close, and a Tab cycle
 * that keeps the keyboard inside the dialog it just covered the map with. The
 * phone path gets all of that from Sheet; this one had none of it.
 */
export function ChooseAreaDesktopDialog({
  open,
  opening = false,
  area = false,
  onClose,
  children,
}: {
  open: boolean;
  area?: boolean;
  /** The arrival card opened this dialog as the opening flow's area step. */
  opening?: boolean;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const dialogRef = useRef<HTMLDivElement | null>(null);

  useDismissOnEscape(open, onClose, dialogRef, false, false, true);

  useEffect(() => {
    if (!open) return;
    const previous =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialogRef.current?.focus();
    return () => {
      if (previous && document.contains(previous)) previous.focus();
    };
  }, [open]);

  useEffect(() => {
    if (open) dialogRef.current?.focus();
  }, [area, open]);

  if (!open) return null;

  const cycleTab = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Tab") return;
    const node = dialogRef.current;
    if (!node) return;
    const stops = [...node.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
      (element) => element.offsetParent !== null || element === node,
    );
    if (stops.length === 0) return;
    const first = stops[0]!;
    const last = stops[stops.length - 1]!;
    const active = document.activeElement;
    if (event.shiftKey && (active === first || active === node)) {
      event.preventDefault();
      last.focus();
      return;
    }
    if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  };

  return (
    <>
      <button
        type="button"
        className="chooseAreaDesktopScrim"
        aria-label={area ? "Close area" : "Close choose area"}
        onClick={onClose}
      />
      <div
        ref={dialogRef}
        className="chooseAreaDesktop"
        role="dialog"
        aria-modal="true"
        aria-labelledby="choose-area-desktop-title"
        tabIndex={-1}
        onKeyDown={cycleTab}
      >
        <div className="chooseAreaDesktopHead">
          <div className="chooseAreaDesktopHeading">
            {opening ? <Kicker>{CHOOSE_AREA_OPENING_HEADING.kicker}</Kicker> : null}
            <h2
              id="choose-area-desktop-title"
              className="chooseAreaSectionTitle chooseAreaDesktopTitle"
            >
              {area ? MAP_SHEET_TITLES.area : opening ? CHOOSE_AREA_OPENING_HEADING.title : MAP_SHEET_TITLES["choose-area"]}
            </h2>
          </div>
          <button
            type="button"
            className="chooseAreaDesktopClose"
            aria-label={area ? "Close area" : "Close choose area"}
            onClick={onClose}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>
        {children}
      </div>
    </>
  );
}
