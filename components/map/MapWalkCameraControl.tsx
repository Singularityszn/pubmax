"use client";

import { Crosshair } from "lucide-react";
import { useLayoutEffect, useRef } from "react";

import NightMapReturn from "@/components/night/NightMapReturn";

export default function MapWalkCameraControl({ onRecenter }: { onRecenter: () => void }) {
  const control = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const node = control.current;
    const shell = node?.closest<HTMLElement>(".appShell");
    if (!node || !shell) return;
    const desktop = window.matchMedia("(min-width: 1024px)");
    const publish = () => {
      if (desktop.matches) shell.style.setProperty("--map-camera-stack-height", `${node.getBoundingClientRect().height}px`);
      else shell.style.removeProperty("--map-camera-stack-height");
    };
    const observer = new ResizeObserver(publish);
    observer.observe(node);
    desktop.addEventListener("change", publish);
    publish();
    return () => {
      observer.disconnect();
      desktop.removeEventListener("change", publish);
      shell.style.removeProperty("--map-camera-stack-height");
    };
  }, []);

  return <div ref={control} className="mapCameraControls" aria-label="Map camera controls" data-focus-trap-exempt="">
    <button type="button" className="mapRecenterBtn" onClick={onRecenter} aria-label="Show whole walk" title="Show whole walk">
      <Crosshair size={14} aria-hidden />
      Show whole walk
    </button>
    <NightMapReturn />
  </div>;
}
