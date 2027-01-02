"use client";

import { MapPinOff } from "lucide-react";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";

import { useAuth } from "@/components/auth/authContext";
import { ICON_SIZE } from "@/lib/iconScale";
import { adoptLiveShareMarks, askLiveShareStop, liveShareMarkSnapshot, readLiveShareMarks, subscribeLiveShareMarks } from "@/lib/liveShareMark";
import { useMapCameraSlot } from "@/lib/mapCameraSlot";

const subscribeMarks = (onChange: () => void) => subscribeLiveShareMarks(() => onChange());

function subscribeOnline(onChange: () => void): () => void {
  window.addEventListener("online", onChange);
  window.addEventListener("offline", onChange);
  return () => {
    window.removeEventListener("online", onChange);
    window.removeEventListener("offline", onChange);
  };
}

/**
 * Stop sharing, for the Plan the share itself names. It reads no list of
 * people and no current Plan, so neither a lost connection nor another Plan
 * can take it away. It goes when the server confirms the Stop.
 */
export default function LiveShareStops({ currentPlanId }: { currentPlanId?: string }) {
  const snapshot = useSyncExternalStore(subscribeMarks, liveShareMarkSnapshot, () => "");
  const online = useSyncExternalStore(subscribeOnline, () => navigator.onLine !== false, () => true);
  const [expired, setExpired] = useState(0);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- a night that ends changes the answer, not the stored string
  const marks = useMemo(() => readLiveShareMarks(snapshot), [snapshot, expired]);
  const { user, loading } = useAuth();
  const signedIn = !loading && user !== null;
  const any = marks.length > 0;
  const slot = useMapCameraSlot(any);

  // After a reload the share is known only from its mark, so its module takes it up again.
  useEffect(() => {
    if (signedIn && any && online) void adoptLiveShareMarks().catch(() => undefined);
  }, [signedIn, any, online]);
  useEffect(() => {
    if (!marks.length) return;
    const next = Math.min(...marks.map((mark) => Date.parse(mark.endsAt)));
    const timer = window.setTimeout(() => setExpired((count) => count + 1), Math.max(0, next - Date.now()) + 1);
    return () => window.clearTimeout(timer);
  }, [marks]);

  if (!any) return null;
  const buttons = marks.map((mark) => {
    const label = !mark.stopAsked ? "Stop sharing" : online ? "Stopping" : "Stops when you’re online";
    const elsewhere = mark.title && mark.planId !== currentPlanId ? mark.title : null;
    return (
      <button key={mark.planId} type="button" className="mapRecenterBtn liveShareStop" onClick={() => askLiveShareStop(mark.planId)}
        aria-label={mark.title ? `${label}: ${mark.title}` : label}>
        <MapPinOff size={ICON_SIZE.inline} aria-hidden="true" />
        <span aria-live="polite">{label}</span>{elsewhere ? <span className="liveShareStop__plan">{elsewhere}</span> : null}
      </button>
    );
  });
  return slot ? createPortal(buttons, slot) : <div className="mapCameraControls"><div className="mapCameraLive">{buttons}</div></div>;
}
