import { applyDrinkLane, DEFAULT_DRINK_LANE } from "@/lib/drinkLanes";
import { withoutSearchDrinkWords } from "@/lib/mapSearchView";
import type { Filters } from "@/lib/venues";

// The phone map's drink chips (#3913): one tap puts the map under a drink.
// Each chip is a filter the map already has. Lager, Ale and Cider are pint
// subtypes, Guinness is a pint brand, and Wine is a lane. A chip adds no price
// of its own: the pins keep the figures the map already trusts.

export type MapDrinkChipId = "pints" | "lager" | "ale" | "guinness" | "cider" | "wine";

export type MapDrinkChip = { id: MapDrinkChipId; label: string };

export const MAP_DRINK_CHIPS: readonly MapDrinkChip[] = [
  { id: "lager", label: "Lager" },
  { id: "ale", label: "Ale" },
  { id: "guinness", label: "Guinness" },
  { id: "cider", label: "Cider" },
  { id: "wine", label: "Wine" },
];

export const MORE_DRINK_PINT_CHIPS = MAP_DRINK_CHIPS.filter((chip) => chip.id !== "wine");

const PINT_SUBTYPES: Partial<Record<MapDrinkChipId, string>> = {
  lager: "beer-lager",
  ale: "beer-ale",
  cider: "beer-cider",
};

const PINT_BRANDS: Partial<Record<MapDrinkChipId, string>> = {
  guinness: "guinness",
};

function isPintLane(filters: Filters): boolean {
  return filters.drinkCategory === "" || filters.drinkCategory === DEFAULT_DRINK_LANE;
}

/** True when the map filters rest on plain pints (independent of saved favourite pint). */
export function isPintsChipPressed(filters: Filters): boolean {
  return isPintLane(filters) && !filters.topShelfOnly && !filters.drinkBrand && !filters.drinkSubtype;
}

/** The chip the filters match, or null when none does. */
export function activeMapDrinkChip(filters: Filters): MapDrinkChipId | null {
  if (filters.drinkCategory === "wine" && !filters.drinkBrand && !filters.drinkSubtype) return "wine";
  if (!isPintLane(filters) || filters.topShelfOnly) return null;
  for (const chip of MAP_DRINK_CHIPS) {
    const subtype = PINT_SUBTYPES[chip.id];
    const brand = PINT_BRANDS[chip.id];
    if (subtype && filters.drinkSubtype === subtype && !filters.drinkBrand) return chip.id;
    if (brand && filters.drinkBrand === brand && !filters.drinkSubtype) return chip.id;
  }
  return null;
}

/**
 * The filters after a chip tap. Tapping the chip already on returns the map to
 * its resting pint lane, so every chip is its own way back.
 */
export function filtersForMapDrinkChip(filters: Filters, id: MapDrinkChipId): Filters {
  const resting = applyDrinkLane(filters, DEFAULT_DRINK_LANE, { clearRefinements: true });
  if (id === "pints") return resting;
  if (activeMapDrinkChip(filters) === id) return resting;
  if (id === "wine") return applyDrinkLane(filters, "wine", { clearRefinements: true });
  return {
    ...resting,
    drinkCategory: DEFAULT_DRINK_LANE,
    drinkSubtype: PINT_SUBTYPES[id] ?? "",
    drinkBrand: PINT_BRANDS[id] ?? "",
  };
}

/**
 * A chip tap on the map. The drink view leaves any food or no-alcohol lens, and
 * Wine drops the favourite pint, as a lane switch does.
 */
export function pickMapDrinkChip(id: MapDrinkChipId, map: {
  experienceLens: string;
  changeExperienceLens: (lens: "all") => void;
  changeFavoritePint: (pint: null) => void;
  setFilters: (update: (current: Filters) => Filters) => void;
}): void {
  if (map.experienceLens !== "all") map.changeExperienceLens("all");
  if (id === "wine") map.changeFavoritePint(null);
  map.setFilters((current) => filtersForMapDrinkChip({ ...current, query: withoutSearchDrinkWords(current.query) }, id));
}
