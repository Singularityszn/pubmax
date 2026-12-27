"use client";

import { useDestinationIntent } from "./useDestinationIntent";
import { clearMapChosenArea } from "@/lib/mapChosenArea";
import Link from "next/link";
import { useEffect, useId, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { Compass, LocateFixed } from "lucide-react";

import {
  DEFAULT_CITY_ID,
  listEnabledCities,
  type CityId,
} from "@/lib/cities";
import { writePreferredCity } from "@/lib/cityPreference";
import {
  PINT_COMPASS_DOOR_NAME,
  PINT_COMPASS_HREF,
  PINT_COMPASS_LABEL,
} from "@/lib/pintCompassDoor";
import type { LeaveMap } from "@/components/map/pubmap/useReplaceRouteQuestion";
import { cityMapShareUrl } from "@/lib/cityMapHref";
import { trackEvent } from "@/lib/analytics";
import { useDismissOnEscape } from "@/lib/useDismissOnEscape";
import {
  UK_TOWN_SEARCH_HREF,
  UK_NATIONAL_ENTRY_LABEL,
  UK_NATIONAL_MAP_HREF,
} from "@/lib/ukNationalBrowse";

import "./citySwitcher.css";

export type CitySwitcherProps = {
  cityId?: CityId;
  variant?: "trigger" | "list";
  /** Keep a longer live area claim in the mobile map pill. */
  triggerLabel?: string;
  className?: string;
  /** Optional first row for the reader's own location. */
  onUseMyLocation?: () => void;
  locationBusy?: boolean;
  /** Open the map's current-area sheet from the city menu. */
  onOpenArea?: () => void;
  onOpenDestination?: () => void;
  onClose?: () => void;
  /** Asks before another map drops the reader's route. Without it a press opens the map at once. */
  leaveMap?: LeaveMap;
  /** Soften the trigger label when the camera is outside the priced city box. */
  outsideCurated?: boolean;
};

function cityShortLabel(displayName: string): string {
  const words = displayName.trim().split(/\s+/).filter(Boolean);
  if (words.length > 1) {
    return words.map((word) => word[0]).join("").slice(0, 3).toUpperCase();
  }
  return displayName.trim().slice(0, 3).toUpperCase();
}

type CitySwitcherListProps = {
  cityId: CityId;
  listId: string;
  onUseMyLocation?: () => void;
  locationBusy: boolean;
  onOpenArea?: () => void;
  onClose?: () => void;
  leaveMap?: LeaveMap;
  outsideCurated: boolean;
};

const openAtOnce: LeaveMap = (_name, go) => {
  go();
  return false;
};

function CitySwitcherList({
  cityId,
  listId,
  onUseMyLocation,
  locationBusy,
  onOpenArea,
  onClose,
  leaveMap = openAtOnce,
  outsideCurated,
}: CitySwitcherListProps) {
  const cities = listEnabledCities();
  const current = cities.find((city) => city.id === cityId) ?? cities[0];
  if (!current) return null;

  /** `name` is null for the city that is already open. */
  const openMap = (event: ReactMouseEvent, name: string | null, href: string, leaving: () => void, fullLoad = false) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey) return;
    let linkOpens = !fullLoad;
    const stays = leaveMap(name, () => {
      leaving();
      if (!linkOpens) window.location.assign(href);
    });
    linkOpens &&= !stays;
    if (!linkOpens) event.preventDefault();
    // A sheet stays open under the question.
    if (!stays || name === null) onClose?.();
  };

  return (
    <ul
      id={listId}
      className="citySwitcherList"
      role="listbox"
      aria-label="Choose city map"
    >
      {onUseMyLocation ? (
        <li role="option" aria-selected={false} className="citySwitcherLocation">
          <button
            type="button"
            className="citySwitcherLink citySwitcherLocationLink"
            disabled={locationBusy}
            onClick={() => {
              onClose?.();
              onUseMyLocation();
            }}
          >
            <LocateFixed size={16} aria-hidden="true" />
            <span>{locationBusy ? "Locating" : "Use my location"}</span>
          </button>
        </li>
      ) : null}
      {onUseMyLocation ? (
        // The Pint Compass sits beside Near me, its sibling: both answer from
        // where the reader stands. A link, prefetched only on intent.
        <li role="option" aria-selected={false} className="citySwitcherCompass">
          <Link<string>
            href={PINT_COMPASS_HREF}
            prefetch={false}
            className="citySwitcherLink citySwitcherLocationLink"
            aria-label={PINT_COMPASS_DOOR_NAME}
            onClick={() => onClose?.()}
          >
            <Compass size={16} aria-hidden="true" />
            <span>{PINT_COMPASS_LABEL}</span>
          </Link>
        </li>
      ) : null}
      {onOpenArea ? (
        <li role="option" aria-selected={false} className="citySwitcherArea">
          <button
            type="button"
            className="citySwitcherLink citySwitcherAreaLink"
            onClick={() => {
              onClose?.();
              onOpenArea();
            }}
          >
            This area
          </button>
        </li>
      ) : null}
      {cities.map((city) => {
        const selected = city.id === current.id && !outsideCurated;
        return (
          <li key={city.id} role="option" aria-selected={selected}>
            <Link<string>
              href={cityMapShareUrl(city.id)}
              prefetch={false}
              className={selected ? "citySwitcherLink isActive" : "citySwitcherLink"}
              onClick={(event) => openMap(event, city.id === current.id ? null : city.displayName, cityMapShareUrl(city.id), () => {
                clearMapChosenArea();
                writePreferredCity(city.id);
                if (city.id !== current.id) trackEvent("map_area_switched");
              })}
            >
              {city.displayName}
            </Link>
          </li>
        );
      })}
      <li role="option" aria-selected={false} className="citySwitcherNational">
        {/* National browse is a /map arrival that renders per request (the
            document twin), so a prefetch on sight is a real server render
            (__tests__/linkPrefetchFence.test.ts). */}
        <Link<string>
          href={UK_NATIONAL_MAP_HREF}
          prefetch={false}
          className="citySwitcherLink citySwitcherNationalLink"
          // A map with an address of its own stays mounted on a soft arrival and keeps its route, so this one loads in full.
          onClick={(event) => openMap(event, "UK and Ireland", UK_NATIONAL_MAP_HREF, () => {}, true)}
        >
          {UK_NATIONAL_ENTRY_LABEL}
        </Link>
        <Link<string>
          href={UK_TOWN_SEARCH_HREF}
          className="citySwitcherLink citySwitcherNationalLink"
          onClick={() => onClose?.()}
        >
          Search a town
        </Link>
      </li>
    </ul>
  );
}

function CitySwitcherTrigger({
  cityId,
  triggerLabel,
  className,
  onUseMyLocation,
  locationBusy = false,
  onOpenArea,
  onOpenDestination,
  leaveMap = openAtOnce,
  outsideCurated = false,
}: CitySwitcherProps) {
  const destination = useDestinationIntent();
  const cities = listEnabledCities();
  const listId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const current = cities.find((city) => city.id === cityId) ?? cities[0];
  const close = () => {
    setOpen(false);
    triggerRef.current?.focus();
  };
  useDismissOnEscape(open && cities.length >= 2 && Boolean(current), close, rootRef);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: MouseEvent | PointerEvent) => {
      const root = rootRef.current;
      if (!root) return;
      if (event.target instanceof Node && !root.contains(event.target)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [open]);

  if (cities.length < 2 || !current) return null;

  // A chosen area is a NAME, and the chip's own sentence is a claim about it.
  // The three-letter city code is the plain city's affordance for a narrow
  // desktop; it may not stand in for an area, because "CAM" is not contained in
  // "Map area: Camden", so a voice-control reader would say the wrong word and
  // the reader who picked Camden would still be looking at LON.
  //
  // The question is whether the label names something OTHER than this city, not
  // whether a label was supplied: the map hands one down on every render and it
  // falls back to the city's own display name, so "a label exists" would answer
  // yes always and retire the code even when nobody has chosen anything.
  const suppliedLabel = destination?.kind === "area" ? destination.name : triggerLabel?.trim() ?? "";
  const namedArea =
    suppliedLabel && suppliedLabel !== current.displayName ? suppliedLabel : null;

  return (
    <div
      ref={rootRef}
      className={`${className ?? ""} ${
        open ? "citySwitcher isOpen" : "citySwitcher"
      }${namedArea ? " citySwitcher--named" : ""}`.trim()}
    >
      <button
        type="button"
        className="citySwitcherTrigger"
        ref={triggerRef}
        aria-haspopup={destination ? "dialog" : "listbox"}
        aria-expanded={destination ? undefined : open}
        aria-controls={destination ? undefined : listId}
        aria-label={destination ? `Destination: ${destination.name}. Change destination` : `Map area: ${namedArea ?? current.displayName}. Change city`}
        onClick={() => destination && onOpenDestination ? onOpenDestination() : setOpen((value) => !value)}
      >
        <span className="citySwitcherLabel citySwitcherLabelFull">
          {namedArea ?? current.displayName}
        </span>
        {namedArea ? null : (
          <span className="citySwitcherLabel citySwitcherLabelShort" aria-hidden="true">
            {cityShortLabel(current.displayName)}
          </span>
        )}
        <span className="citySwitcherCaret" aria-hidden="true" />
      </button>
      {open ? (
        <CitySwitcherList
          cityId={current.id}
          listId={listId}
          onUseMyLocation={onUseMyLocation}
          locationBusy={locationBusy}
          onOpenArea={onOpenArea}
          onClose={close}
          leaveMap={(name, go) => {
            // The menu goes before the question opens, so the question gives its focus back to the trigger.
            close();
            return leaveMap(name, go);
          }}
          outsideCurated={outsideCurated ?? false}
        />
      ) : null}
    </div>
  );
}

/**
 * Compact city picker for map chrome. The list variant is also used inside the
 * mobile Area sheet, so it has no router hook and remains renderable in tests.
 */
export default function CitySwitcher(props: CitySwitcherProps) {
  const {
    cityId = DEFAULT_CITY_ID,
    variant = "trigger",
    locationBusy = false,
    outsideCurated = false,
    onUseMyLocation,
    onClose,
    onOpenArea,
    leaveMap,
  } = props;

  if (variant === "list") {
    return (
      <div className="citySwitcher citySwitcher--list">
        <CitySwitcherList
          cityId={cityId}
          listId="citySwitcherList"
          onUseMyLocation={onUseMyLocation}
          locationBusy={locationBusy}
          onOpenArea={onOpenArea}
          onClose={onClose}
          leaveMap={leaveMap}
          outsideCurated={outsideCurated}
        />
      </div>
    );
  }

  return <CitySwitcherTrigger {...props} cityId={cityId} locationBusy={locationBusy} outsideCurated={outsideCurated} />;
}
