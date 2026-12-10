"use client";

import { useSyncExternalStore, type ComponentProps } from "react";
import FairPintFlow from "./FairPintFlow";
import {
  fairPintActive,
  subscribeFairPintActive,
  earlyFairPintClosed,
  earlyFairPintDragging,
  fairPintSearchSuppresses,
} from "@/lib/fairPint";
import {
  shouldShowMapFirstVisitArrival,
  subscribeMapFirstVisitArrival,
} from "@/lib/mapFirstVisitArrival";

export default function FairPintGate({
  requested,
  ...props
}: ComponentProps<typeof FairPintFlow> & { requested: boolean }) {
  const eligible = useSyncExternalStore(
    subscribeMapFirstVisitArrival,
    () =>
      new URLSearchParams(location.search).has("max") && Number.isFinite(Number(new URLSearchParams(location.search).get("max"))) &&
      !window.matchMedia?.("(max-width: 640px)").matches &&
      location.hash !== "#explore" &&
      !earlyFairPintClosed() &&
      !earlyFairPintDragging() &&
      !fairPintSearchSuppresses(location.search) && shouldShowMapFirstVisitArrival({ pinsRevealed: true, search: "" }),
    () => false,
  );
  const active = useSyncExternalStore(subscribeFairPintActive, fairPintActive, () => false);
  return !earlyFairPintDragging() && (requested || (!props.mobile && (eligible || active))) ? <FairPintFlow {...props} /> : null;
}
