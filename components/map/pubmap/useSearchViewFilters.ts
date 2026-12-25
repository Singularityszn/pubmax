import { useCallback, useMemo, type Dispatch, type SetStateAction } from "react";

import { filtersForSearchView, storedFiltersFromView } from "@/lib/drinkLanes";
import type { Filters } from "@/lib/venues";

/**
 * The view a search shows over the reader's stored filters. A drink word in
 * the query borrows its lane in the view only. Controls that show the view
 * write through `setViewFilters`, so the borrowed lane is never stored,
 * persisted or put in the URL.
 */
export function useSearchViewFilters(storedFilters: Filters, setFilters: Dispatch<SetStateAction<Filters>>, namedPintsAvailable: boolean) {
  const filters = useMemo(() => filtersForSearchView(storedFilters, namedPintsAvailable), [storedFilters, namedPintsAvailable]);
  const setViewFilters = useCallback(
    (next: Filters) => setFilters((stored) => storedFiltersFromView(stored, next, namedPintsAvailable)),
    [setFilters, namedPintsAvailable],
  );
  return { filters, setViewFilters };
}
