"use client";

import { createContext, useContext, useEffect, useRef } from "react";

import type { PlanNightPlace } from "@/components/map/PlanNightMap";
import type { PubComparisonCatalogue } from "@/lib/pubComparison";

// A closed comparison leaves the original Plan map alone. An open comparison
// without a selected pub must not show the planner's default London backdrop.
export const ComparisonMap = createContext<((place: PlanNightPlace | null | undefined) => void) | null>(null);

export function useComparisonMap(origin: PubComparisonCatalogue["origin"]) {
  const form = useRef<HTMLFormElement>(null);
  const show = useContext(ComparisonMap);
  const lat = origin?.lat;
  const lng = origin?.lng;
  useEffect(() => {
    const element = form.current;
    if (!element || !show) return;
    const doors: HTMLDetailsElement[] = [];
    for (let door = element.closest("details"); door; door = door.parentElement?.closest("details") ?? null) {
      doors.push(door);
    }
    const update = () => {
      if (doors.some((door) => !door.open)) return show(undefined);
      show(lat != null && lng != null ? { lat, lng, isPub: true, price: null } : null);
    };
    update();
    for (const door of doors) door.addEventListener("toggle", update);
    return () => {
      for (const door of doors) door.removeEventListener("toggle", update);
      show(undefined);
    };
  }, [show, lat, lng]);
  return form;
}
