import { useCallback, useState, type SetStateAction } from "react";
import { activeDrinkLane, filtersForSearchView } from "@/lib/drinkLanes";
import type { Filters } from "@/lib/venues";

export function useDrinkBudgetFilters(initial: () => Filters, initialCap: number | null, cityId: string) {
  const [state, setState] = useState(() => ({ filters: initial(), cap: cityId === "london" ? initialCap : null, cityId }));
  if (state.cityId !== cityId) setState({ ...state, cityId, cap: null });
  const setFilters = useCallback((action: SetStateAction<Filters>) => {
    setState((current) => {
      const filters = typeof action === "function" ? action(current.filters) : action;
      const changedLane = activeDrinkLane(filtersForSearchView(filters).drinkCategory) !== activeDrinkLane(filtersForSearchView(current.filters).drinkCategory);
      return { ...current, filters, cap: changedLane ? null : current.cap };
    });
  }, []);
  const setDrinkMaxPence = useCallback((cap: number | null) => setState((current) => ({ ...current, cap })), []);
  return { storedFilters: state.filters, setFilters, drinkMaxPence: cityId === "london" ? state.cap : null, setDrinkMaxPence };
}
