"use client";

import { requestCurrentPosition } from "@/lib/mapLocationExposure";
import { useEffect, useRef, useState } from "react";

import { lazyPanel } from "@/components/map/lazyPanel";
import { authedActionFetch } from "@/lib/authedFetch";
import { errorMessageFrom } from "@/lib/apiErrorMessage";
import { emitBeenHereChanged } from "@/lib/beenHere";

const RankAfterVisitCard = lazyPanel(
  () => import("@/components/pubs/RankAfterVisitCard"),
  "The ranking did not open.",
);

export default function NearbyVisitCheckIn({ venueId, pubName, handle, disabled, onStart }: {
  venueId: string;
  pubName?: string;
  handle: string;
  disabled: boolean;
  onStart(): ((saved: boolean) => boolean) | null;
}) {
  const [busy, setBusy] = useState(false);
  const [receipt, setReceipt] = useState<{ checkedIn: boolean; message: string } | null>(null);
  const request = useRef<AbortController | null>(null);
  const finish = useRef<((saved: boolean) => boolean) | null>(null);
  useEffect(() => () => {
    request.current?.abort();
    finish.current?.(false);
  }, []);

  async function checkIn() {
    if (disabled || busy) return;
    const settle = onStart();
    if (!settle) return;
    finish.current = settle;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setReceipt(null);
    try {
      if (!navigator.geolocation) throw new Error("This browser can't check your location. You can still save Been here.");
      const position = await new Promise<GeolocationPosition>((resolve, reject) => {
        requestCurrentPosition(resolve, reject, { enableHighAccuracy: true, maximumAge: 0, timeout: 10_000 });
      });
      controller.signal.throwIfAborted();
      finish.current = null;
      const response = await authedActionFetch("/api/saved-pubs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ handle, venueId, action: "nearbyCheckIn", location: {
          lat: position.coords.latitude, lng: position.coords.longitude,
          accuracy: position.coords.accuracy, timestamp: position.timestamp,
        } }),
      }, { requiresIdentity: true });
      const body = await response.json();
      if (!response.ok || body?.checkedIn !== true) {
        throw new Error(errorMessageFrom(body, "Couldn't confirm that check-in. Try again."));
      }
      const current = settle(true);
      emitBeenHereChanged();
      if (!current) return;
      if (!controller.signal.aborted) setReceipt({ checkedIn: true, message: "Nearby visit checked. Saved to Been here." });
    } catch (error) {
      if (!controller.signal.aborted) setReceipt({
        checkedIn: false,
        message: error instanceof Error ? error.message : "Couldn't check your location. You can still save Been here.",
      });
    } finally {
      settle(false);
      finish.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return <div>
    <p className="saveToListToast">Check in here using your location. We keep the pub and time, not your exact location.</p>
    <button type="button" className="saveToListChip" disabled={disabled || busy} onClick={() => void checkIn()}>
      {busy ? "Checking nearby…" : "Check in nearby"}
    </button>
    {receipt ? <p className="saveToListToast" role="status">{receipt.message}</p> : null}
    {receipt?.checkedIn && pubName ? <RankAfterVisitCard visits={[{ venueId, venueName: pubName }]} /> : null}
  </div>;
}
