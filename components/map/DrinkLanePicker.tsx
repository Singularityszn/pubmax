"use client";

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentType,
} from "react";

import DrinkCoverage, { type MapDrinkCoverage } from "@/components/map/DrinkCoverage";
import TwentyBuysChip from "@/components/map/twentyBuys/TwentyBuysChip";

import { GlassWater, X } from "lucide-react";

import { IconButton } from "@/components/ui/icon-button";
import { MAP_DRINK_LANES, type DrinkLane } from "@/lib/drinkLanes";
import type { DrinkCategory } from "@/lib/drinks";
import {
  drinkLensCoverageNote,
  type CategoryPriceIndexStatus,
} from "@/lib/mapExperienceLens";
import { useFinePointer } from "@/lib/useFinePointer";
import { MORE_DRINK_PINT_CHIPS, type MapDrinkChipId } from "@/lib/mapDrinkChips";

import "./drinkLanePicker.css";

type TapHandlesProps = {
  lanes: readonly DrinkLane[];
  lane: DrinkCategory;
  onChange: (lane: DrinkCategory) => void;
};

const TAP_ROW_MIN_WIDTH = MAP_DRINK_LANES.length * 52 + 120;

let tapHandlesModule: Promise<{ default: ComponentType<TapHandlesProps> }> | null = null;

export function preloadDrinkLaneTapHandles(): Promise<{ default: ComponentType<TapHandlesProps> }> {
  tapHandlesModule ??= import("@/components/map/DrinkLaneTapHandles").catch((error: unknown) => {
    tapHandlesModule = null;
    throw error;
  });
  return tapHandlesModule;
}

const HOME_PAGE_DRINK_LANE_ORDER: readonly DrinkCategory[] = [
  "beer",
  "wine",
  "cocktail",
  "alcohol-free",
  "coffee",
];

const DRINK_LANES_BY_CATEGORY = new Map(
  MAP_DRINK_LANES.map((lane) => [lane.category, lane]),
);

const HOME_PAGE_ORDERED_DRINK_LANES = [
  ...HOME_PAGE_DRINK_LANE_ORDER.flatMap((category) => {
    const lane = DRINK_LANES_BY_CATEGORY.get(category);
    return lane ? [lane] : [];
  }),
  ...MAP_DRINK_LANES.filter(
    (lane) => !HOME_PAGE_DRINK_LANE_ORDER.includes(lane.category),
  ),
];

/**
 * The drink the map is under, as a control the reader can see.
 *
 * It used to be a `<select>` labelled "Drink" tucked beside the pint-brand
 * picker, and on a phone it was two taps inside the Filters sheet. A map that
 * is showing cocktail prices is a different map, so the choice is a named
 * control of its own at both sizes and its options are all visible at once.
 *
 * The table it renders is `MAP_DRINK_LANES`, so it cannot offer a drink the map
 * has no honest label or figure for, and it cannot name one differently from
 * the picker on the other viewport.
 */
export default function DrinkLanePicker({
  lane,
  status = "ready",
  coverage,
  variant = "panel",
  twentyBuys = true,
  onChange,
  activeMapChip = null,
  onMapChipChange,
  onClose,
}: {
  lane: DrinkCategory;
  /** How complete the selected lane's cross-venue read was, for the note. */
  status?: CategoryPriceIndexStatus;
  coverage?: MapDrinkCoverage;
  variant?: "panel" | "sheet";
  /** False in a view where a price is not a drink (food, no alcohol), so the £20 lens has nothing to count. */
  twentyBuys?: boolean;
  onChange: (lane: DrinkCategory) => void;
  activeMapChip?: MapDrinkChipId | null;
  onMapChipChange?: (id: MapDrinkChipId) => void;
  onClose?: () => void;
}) {
  const sectionRef = useRef<HTMLElement | null>(null);
  const finePointer = useFinePointer();
  const [roomy, setRoomy] = useState(false);
  const [TapHandles, setTapHandles] = useState<ComponentType<TapHandlesProps> | null>(null);

  useLayoutEffect(() => {
    if (variant === "sheet") return;
    const node = sectionRef.current;
    if (!node) return;
    // offsetWidth, because the tray opens on a scale transform.
    const measure = () => setRoomy(node.offsetWidth >= TAP_ROW_MIN_WIDTH);
    measure();
    if (typeof ResizeObserver !== "function") return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [variant]);

  const wantsTaps = variant === "panel" && finePointer && roomy;
  useEffect(() => {
    if (!wantsTaps || TapHandles) return;
    let alive = true;
    void preloadDrinkLaneTapHandles()
      .then((mod) => {
        if (alive) setTapHandles(() => mod.default);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [wantsTaps, TapHandles]);

  const active = HOME_PAGE_ORDERED_DRINK_LANES.find((option) => option.category === lane);
  // A lane still loading, or one we could not read, must not be worded as a
  // settled map. The default pint lane has no cross-venue index to report on.
  const note = active?.isDefault
    ? null
    : drinkLensCoverageNote(active?.noun ?? "this drink", status);

  return (
    <section
      ref={sectionRef}
      className={
        variant === "sheet"
          ? "drinkLanePicker drinkLanePicker--sheet"
          : "drinkLanePicker"
      }
      aria-label="Drink lane"
    >
      {/* The phone sheet's chrome already prints the one heading this surface
          gets (MAP_SHEET_TITLES), so the panel copy carries it only where there
          is no chrome above it. */}
      {variant === "sheet" ? null : (
        <div className="drinkLanePickerHead">
          <GlassWater size={16} aria-hidden="true" />
          <span>What are you drinking?</span>
          {onClose ? (
            <IconButton variant="ghost" className="drinkLanePickerClose" aria-label="Close drink choices" onClick={onClose}>
              <X size={16} aria-hidden="true" />
            </IconButton>
          ) : null}
        </div>
      )}
      {wantsTaps && TapHandles ? (
        <TapHandles lanes={HOME_PAGE_ORDERED_DRINK_LANES} lane={lane} onChange={onChange} />
      ) : (
        <div
          className="drinkLanePickerOptions"
          role="group"
          aria-label="Drink prices shown on the map"
        >
          {HOME_PAGE_ORDERED_DRINK_LANES.map((option) => {
            const selected = option.category === lane;
            return (
              <button
                key={option.category}
                type="button"
                className={
                  selected
                    ? "drinkLanePickerOption isSelected"
                    : "drinkLanePickerOption"
                }
                aria-pressed={selected}
                onClick={() => onChange(option.category)}
              >
                {option.label}
              </button>
            );
          })}
        </div>
      )}
      {variant === "sheet" && onMapChipChange ? (
        <div className="drinkLanePickerMapChips" role="group" aria-label="Pint styles">
          {MORE_DRINK_PINT_CHIPS.map((chip) => (
            <button key={chip.id} type="button" aria-pressed={activeMapChip === chip.id}
              className={activeMapChip === chip.id ? "drinkLanePickerMapChip isSelected" : "drinkLanePickerMapChip"}
              onClick={() => onMapChipChange(chip.id)}>
              {chip.label}
            </button>
          ))}
        </div>
      ) : null}
      {twentyBuys ? <TwentyBuysChip drink={lane} /> : null}
      <p className="drinkLanePickerNote">
        {active?.isDefault
          ? "Pin colours follow the cheapest pint on record."
          : `Pin colours follow ${active?.noun ?? "drink"} prices. Pubs without a price stay grey.`}
      </p>
      {coverage ? <DrinkCoverage category={lane} coverage={coverage} /> : null}
      {!coverage && note ? (
        <p className="drinkLanePickerStatus" role="status" aria-live="polite">
          {note}
        </p>
      ) : null}
    </section>
  );
}
