"use client";

import { fairPintActive, subscribeFairPintActive, supportsFairPint } from "@/lib/fairPint";
import { useSyncExternalStore } from "react";

import { useDestinationIntent } from "./useDestinationIntent";
import { useMapReaderPosition } from "@/components/map/useMapReaderPosition";
import {
  shouldShowMapFirstVisitArrival,
  subscribeMapFirstVisitArrival,
} from "@/lib/mapFirstVisitArrival";

export function useMapArrivalCard({
  mobile,
  cityId,
  onLocationExposure,
  pinsRevealed,
  recoveryToastActive,
  search,
}: {
  mobile: boolean;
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
  const visible = !destination && ((supportsFairPint(cityId) && active) || (!mobile && eligible));

  return { readerPosition, visible };
}
