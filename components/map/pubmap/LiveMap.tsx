"use client";

import { Component, useEffect, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { waitForFairPintRelease } from "@/components/map/fairpint/FairPintBridge";
import { MapAppSlot } from "./MapAppSlot";
import { LiveMapFrame } from "./LiveMapFrame";
import { useLiveMap, type LiveMapModel } from "./useLiveMap";
import type { MapEntry } from "./useMapSession";
import "@/components/map/mapSplitList.css";
import "@/components/map/mapToolbar.css";
import "./openingControls.css";

type App = typeof import("@/components/PubMap").default;

class ControlsBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }

  render() {
    return this.state.failed ? (
      <aside className="mapControlFailure" role="alert">
        Map controls could not load.
        <Button variant="secondary" onClick={() => window.location.reload()}>Reload controls</Button>
      </aside>
    ) : this.props.children;
  }
}

function LoadControls({ model }: { model: LiveMapModel }) {
  const [Application, setApplication] = useState<App | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const { session, viewport } = model;
  const eligible = session.mobileViewport && session.isLondon && !session.arrivalSearch &&
    !session.restoredMobileSession && !session.mapResumeSeed && !session.explicitArrivalIntent;
  const ready = !eligible || !!session.liveMap || session.mapCanvasErrored ||
    viewport.mapCanvasUnavailable || viewport.mapRecoverySlow || session.venueIndexFailed;

  useEffect(() => {
    if (!ready || Application) return;
    let cancelled = false;
    void import("@/components/PubMap").then(async (module) => {
      if (cancelled) return;
      await waitForFairPintRelease();
      if (!cancelled) setApplication(() => module.default);
    }).catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, [Application, ready, attempt]);

  if (Application) return <Application model={model} />;
  if (!failed) return null;
  return (
    <aside className="mapControlFailure" role="alert">
      Map controls could not load.
      <Button variant="secondary" onClick={() => {
        if (attempt) window.location.reload();
        else { setFailed(false); setAttempt(1); }
      }}>{attempt ? "Reload controls" : "Retry controls"}</Button>
    </aside>
  );
}

export default function LiveMap(entry: MapEntry) {
  const model = useLiveMap(entry);
  return (
    <MapAppSlot opening={<LiveMapFrame model={model} />}>
      <ControlsBoundary><LoadControls model={model} /></ControlsBoundary>
    </MapAppSlot>
  );
}
