"use client";

import { ICON_SIZE } from "@/lib/iconScale";
import { Crosshair } from "lucide-react";
import { useLayoutEffect, useRef } from "react";

import { setMapCameraSlot, useMapCameraSlotWanted } from "@/lib/mapCameraSlot";
import { useMapNight } from "@/components/map/useMapNight";
import { NightMapReturn } from "@/components/night/NightMapReturn";
import { useAccountlessSeat } from "@/components/plan/useGuestPlans";

type Recenter = (() => void) | null;

/** A night with one stop draws no walk, and still needs its way back. */
export default function MapWalkCameraControl({ onRecenter }: { onRecenter: Recenter }) {
  const night = useMapNight();
  // Night mode needs an account, so a seat without one has none.
  const accountless = useAccountlessSeat(night?.planId ?? "");
  const nightOn = night?.back && !accountless ? night.planId : null;
  const live = useMapCameraSlotWanted();
  return onRecenter || nightOn || live ? <CameraStack onRecenter={onRecenter} nightOn={nightOn} /> : null;
}

function CameraStack({ onRecenter, nightOn }: { onRecenter: Recenter; nightOn: string | null }) {
  const control = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const node = control.current;
    const shell = node?.closest<HTMLElement>(".appShell");
    if (!node || !shell) return;
    const desktop = window.matchMedia("(min-width: 1024px)");
    const publish = () => {
      const height = `${node.getBoundingClientRect().height}px`;
      shell.style.setProperty(desktop.matches ? "--map-camera-stack-height" : "--map-camera-row-height", height);
      shell.style.removeProperty(desktop.matches ? "--map-camera-row-height" : "--map-camera-stack-height");
    };
    const observer = new ResizeObserver(publish);
    observer.observe(node);
    desktop.addEventListener("change", publish);
    publish();
    return () => {
      observer.disconnect();
      desktop.removeEventListener("change", publish);
      shell.style.removeProperty("--map-camera-stack-height");
      shell.style.removeProperty("--map-camera-row-height");
    };
  }, []);

  return <div ref={control} className="mapCameraControls" aria-label="Map camera controls" data-focus-trap-exempt="">
    {onRecenter ? <button type="button" className="mapRecenterBtn" onClick={onRecenter} aria-label="Show whole walk" title="Show whole walk">
      <Crosshair size={ICON_SIZE.inline} aria-hidden />
      Show whole walk
    </button> : null}
    {nightOn ? <NightMapReturn planId={nightOn} /> : null}
    <div ref={setMapCameraSlot} className="mapCameraLive" />
  </div>;
}
