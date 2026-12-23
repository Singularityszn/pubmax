"use client";

import { fairPintActive, subscribeFairPintActive, supportsFairPint } from "@/lib/fairPint";
import { useSyncExternalStore } from "react";
import { getTourSeenServerSnapshot, getTourSeenSnapshot, subscribeTour } from "@/lib/firstRunTour";
import { isNativeApp } from "@/lib/nativePlatform";
import { promptBudgetHolder, subscribePromptBudget } from "@/lib/promptBudget";

import { useDestinationIntent } from "./useDestinationIntent";
import { useMapReaderPosition } from "@/components/map/useMapReaderPosition";
import {
  shouldShowMapFirstVisitArrival,
  subscribeMapFirstVisitArrival,
} from "@/lib/mapFirstVisitArrival";

export function useMapArrivalCard({
  mobile,
  explicitIntent,
  cityId,
  onLocationExposure,
  pinsRevealed,
  recoveryToastActive,
  search,
}: {
  mobile: boolean;
  explicitIntent: boolean;
  cityId: string;
  onLocationExposure: () => void;
  pinsRevealed: boolean;
  recoveryToastActive: boolean;
  search: string;
}) {
  const destination = useDestinationIntent();
  const eligible = useSyncExternalStore(
    subscribeMapFirstVisitArrival,
    () =>
      shouldShowMapFirstVisitArrival({
        pinsRevealed: supportsFairPint(cityId) || pinsRevealed,
        search,
        recoveryToastActive,
      }),
    () => false,
  );
  const readerPosition = useMapReaderPosition(onLocationExposure);
  const active = useSyncExternalStore(subscribeFairPintActive, fairPintActive, () => false);
  const seen = useSyncExternalStore(subscribeTour, getTourSeenSnapshot, getTourSeenServerSnapshot);
  const holder = useSyncExternalStore(subscribePromptBudget, promptBudgetHolder, () => null);
  // The ordinary London desktop opens its budget card with the same help.
  const budget = supportsFairPint(cityId) && !mobile && typeof window !== "undefined" && window.location.hash !== "#explore";
  const welcome = !budget && !active && eligible && pinsRevealed && !destination && !explicitIntent &&
    !seen && !isNativeApp() && (!holder || holder === "first-run-tour");
  const visible = welcome || (!destination && (active || (budget && eligible)));

  return { readerPosition, visible, welcome };
}
