import { useCallback, useState, type SetStateAction } from "react";
import { activeDrinkLane, filtersForSearchView } from "@/lib/drinkLanes";
import { pourLaneFor } from "@/lib/pourBudgetFilter";
import type { Filters } from "@/lib/venues";

// Pints have their own maxPrice. A temporary pint search leaves the other drink's cap alone.
function pourLane(filters: Filters) {
  const view = activeDrinkLane(filtersForSearchView(filters).drinkCategory);
  const category = view === "beer" ? activeDrinkLane(filters.drinkCategory) : view;
  return category === "beer" ? category : pourLaneFor(category, filters.drinkSubtype) ?? category;
}

export function useDrinkBudgetFilters(initial: () => Filters, initialCap: number | null, cityId: string) {
  const [state, setState] = useState(() => ({ filters: initial(), cap: cityId === "london" ? initialCap : null, cityId }));
  if (state.cityId !== cityId) setState({ ...state, cityId, cap: null });
  const setFilters = useCallback((action: SetStateAction<Filters>) => {
    setState((current) => {
      const filters = typeof action === "function" ? action(current.filters) : action;
      const changedLane = pourLane(filters) !== pourLane(current.filters);
      return { ...current, filters, cap: changedLane ? null : current.cap };
    });
  }, []);
  const setDrinkMaxPence = useCallback((cap: number | null) => setState((current) => ({ ...current, cap })), []);
  return { storedFilters: state.filters, setFilters, drinkMaxPence: cityId === "london" ? state.cap : null, setDrinkMaxPence };
}
