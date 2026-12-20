"use client";

import { useEffect, useState, type ComponentProps, type ReactNode } from "react";
import { fairPence } from "@/lib/fairPintPricing";
import type FairPintMap from "./FairPintMap";
import { waitForFairPintRelease } from "./FairPintBridge";
import { afterBootEngine } from "@/components/map/bootEngineHold";

let mapCode: Promise<typeof import("./FairPintMap")> | undefined;

function loadFairPintMap() {
  return mapCode ??= afterBootEngine().then(() => import("./FairPintMap")).catch((error: unknown) => {
    mapCode = undefined;
    throw error;
  });
}

export function warmFairPintMap(): void {
  void loadFairPintMap().catch(() => {});
}

export default function FairPintMapLoader({ loading, ...props }: Omit<ComponentProps<typeof FairPintMap>, "priceReader"> & { loading: ReactNode }) {
  const [Map, setMap] = useState<typeof FairPintMap | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let cancelled = false;
    // The canvas owns the no-frame watchdog. Waiting for a frame here
    // could leave the loading screen up forever before the watchdog starts.
    void (async () => {
      await waitForFairPintRelease();
      if (cancelled) return;
      const loaded = await loadFairPintMap();
      if (cancelled) return;
      // The reader may have grabbed the price control during the download.
      await waitForFairPintRelease();
      if (!cancelled) setMap(() => loaded.default);
    })().catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, [attempt]);
  if (Map) return <Map {...props} priceReader={fairPence} />;
  return <>{loading}{failed ? (
    <aside className="fairPintCard" role="alert">
      <p>Could not load the map. Your fair pint is still here.</p>
      <button type="button" onClick={() => location.reload()}>Retry loading map</button>
      <button type="button" onClick={() => {
        document.querySelector<HTMLElement>('[data-fair-prelude] [aria-label="Close"]')?.click();
        setFailed(false);
        setAttempt((held) => held + 1);
      }}>Close</button>
    </aside>
  ) : null}</>;
}
