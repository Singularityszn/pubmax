"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";

import {
  coffeePilotListRows,
  filterCoffeePilotCafes,
  type CoffeePilotCafe,
  type CoffeePilotListRow,
  type CoffeePilotStatus,
} from "@/lib/coffeePilot";
import { loadCoffeePilotCafes } from "@/lib/coffeePilotLoader";

export type CoffeePilotState = {
  status: CoffeePilotStatus;
  cafes: readonly CoffeePilotCafe[];
  byId: ReadonlyMap<string, CoffeePilotCafe>;
  /** The same cafes as list rows, cheapest first, at the figure each pin prints. */
  listRows: readonly CoffeePilotListRow[];
  /** Read the pilot again after a failed read. */
  retry: () => void;
};

const NO_CAFES: CoffeePilotCafe[] = [];

/**
 * The Shoreditch pilot cafes, read the first time `wanted` turns true and held
 * for the rest of the visit. A failed read stays failed until the reader asks
 * for it again with `retry`, rather than retrying on every lane switch.
 */
export function useCoffeePilotCafes(wanted: boolean, maxPence: number | null = null): CoffeePilotState {
  const [status, setStatus] = useState<CoffeePilotStatus>("idle");
  const [loadedCafes, setCafes] = useState<CoffeePilotCafe[]>(NO_CAFES);
  const [attempt, setAttempt] = useState(0);

  const startedAttempt = useRef<number | null>(null);

  useEffect(() => {
    if (!wanted || startedAttempt.current === attempt) return;
    startedAttempt.current = attempt;
    queueMicrotask(() => setStatus("loading"));
    loadCoffeePilotCafes().then(
      (loaded) => {
        setCafes(loaded);
        setStatus("ready");
      },
      () => setStatus("failed"),
    );
  }, [attempt, wanted]);

  const retry = useCallback(() => setAttempt((current) => current + 1), []);

  const cafes = useMemo(() => filterCoffeePilotCafes(loadedCafes, maxPence), [loadedCafes, maxPence]);
  const byId = useMemo(
    () => new Map(cafes.map((cafe) => [cafe.id, cafe] as const)),
    [cafes],
  );
  const listRows = useMemo(() => coffeePilotListRows(cafes), [cafes]);
  return { status, cafes, byId, listRows, retry };
}

/**
 * Lets a `venue-osm-` selection go once `release` says no London source has a
 * sheet to open for it (lib/pubMap.ts `coffeePilotSelection` and
 * `londonRestaurantSelection`). It leaves through the map trail's own
 * `rejectSelection`, so the venue entry leaves history with the sheet and a
 * later Back cannot land on it.
 */
export function useReleaseLondonVenueSelection(
  release: boolean,
  selectedVenueId: string,
  rejectSelection: (venueId: string) => void,
  setSelectedVenueId: Dispatch<SetStateAction<string>>,
): void {
  useEffect(() => {
    if (!release) return;
    const released = selectedVenueId;
    queueMicrotask(() => {
      rejectSelection(released);
      setSelectedVenueId((current) => (current === released ? "" : current));
    });
  }, [rejectSelection, release, selectedVenueId, setSelectedVenueId]);
}
