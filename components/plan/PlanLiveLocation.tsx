"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";

import { Button } from "@/components/ui/button";
import { rememberLiveLocationNight } from "@/lib/liveLocationNight";
import { LIVE_LOCATION_STALE_MS } from "@/lib/planLiveLocation";
import { refreshLiveLocationFeed, useLiveLocationFeed } from "@/lib/planLiveLocationFeed";
import {
  liveShareSnapshot,
  startLiveLocationShare,
  stopLiveLocationShare,
  subscribeLiveShare,
  type LiveLocationSeat,
  type LiveShareStatus,
} from "@/lib/planLiveLocationShare";

import "./planLiveLocation.css";

const OFF_SNAPSHOT = { planId: null, status: "off" as const, stopUnconfirmed: false };

const STATUS_LINE: Partial<Record<LiveShareStatus, string>> = {
  busy: "You're already sharing on another plan. Stop that first.",
  asking: "Allow location on your phone.",
  "no-signal": "No signal. Your last spot still shows, with its time.",
  denied: "Location is off, so nobody can see you. Allow it in your settings, then try again.",
  unsupported: "This phone can't share its location here.",
  ended: "Sharing has ended.",
  unstored: "This browser can’t save your Stop, so sharing stays off.",
};

function clock(iso: string): string {
  return new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" }).format(new Date(iso));
}

function lastSeen(updatedAt: string, now: number): string | null {
  const age = now - Date.parse(updatedAt);
  if (age < LIVE_LOCATION_STALE_MS) return null;
  return `last seen ${Math.max(1, Math.round(age / 60_000))} min ago`;
}

/** onMap: the map already lists who is sharing, so only the switch is drawn. */
type Props = { seat: LiveLocationSeat; ownerKey: string; stopOnly?: boolean; onMap?: boolean };

function sharingControls(status: LiveShareStatus, busy: boolean, sharing: boolean, stopUnconfirmed: boolean) {
  const stopping = busy || status === "stopping";
  const watching = status === "asking" || status === "on" || status === "no-signal";
  const canStop = watching || status === "paused" || status === "failed" || status === "stopping";
  const paused = (sharing || status === "paused" || status === "failed" || status === "stopping") && !watching;
  const canResume = paused && !stopUnconfirmed;
  return { stopping, watching, canStop, paused, canResume };
}

/** The remount boundary drops one owner's view before another can paint. */
export default function PlanLiveLocation({ seat, ownerKey, stopOnly = false, onMap = false }: Props) {
  if (!ownerKey || (seat.via === "plan" && !seat.memberToken)) return null;
  return <LiveLocationMember key={`${seat.planId}:${seat.via}:${seat.memberToken ?? ""}:${ownerKey}:${stopOnly}`} seat={seat} stopOnly={stopOnly} onMap={onMap} />;
}

function LiveLocationMember({ seat, stopOnly, onMap }: Pick<Props, "seat" | "stopOnly" | "onMap">) {
  const { view, failed, at } = useLiveLocationFeed(stopOnly ? null : seat);
  const [busy, setBusy] = useState(false);
  const getSnapshot = useCallback(() => liveShareSnapshot(seat.planId), [seat.planId]);
  const share = useSyncExternalStore(subscribeLiveShare, getSnapshot, () => OFF_SNAPSHOT);
  const status: LiveShareStatus = share.planId === seat.planId ? share.status : "off";
  const { stopping, watching, canStop, paused, canResume } = sharingControls(status, busy, view?.sharing ?? false, share.stopUnconfirmed);
  const { planId, via } = seat;

  useEffect(() => {
    if (!onMap && view?.live && view.endsAt) rememberLiveLocationNight({ planId, via, endsAt: view.endsAt });
  }, [view, onMap, planId, via]);

  async function stop() {
    setBusy(true);
    // A Stop that fails shows as unconfirmed, and goes again by itself.
    await stopLiveLocationShare(seat, { endsAt: view?.endsAt }).catch(() => undefined);
    setBusy(false);
  }

  // The map can be open for a plan you are not looking at, so Share there always names it.
  const unnamed = onMap && !view?.title;
  const start = () => startLiveLocationShare(seat, { endsAt: view?.endsAt, title: view?.title });
  const problem = failed ? <p role="alert">Couldn&apos;t load who&apos;s sharing. Try again.</p> : null;
  const line = status === "failed" && share.stopUnconfirmed
    ? "Not stopped yet. Your last spot may still show. We’ll keep trying." : STATUS_LINE[status];
  const statusLine = line ? <p role="status">{line}</p> : null;

  if (!view || stopOnly) {
    return (stopOnly ? canStop : problem || canStop) ? (
      <section className="liveLocation" aria-label="Share your location" aria-busy={stopping}>
        {problem}
        {statusLine}
        {canStop ? <Button variant="secondary" disabled={stopping} onClick={() => void stop()}>{stopping ? "Stopping" : "Stop sharing"}</Button> : null}
        {problem && !stopOnly ? <Button variant="secondary" onClick={() => refreshLiveLocationFeed(seat)}>Try again</Button> : null}
      </section>
    ) : null;
  }

  // An Open Group can hold people you have not met, so this never says friends.
  const audience = via === "crew" ? "Everyone in this group" : "Everyone on this plan";
  const until = view.endsAt ? clock(view.endsAt) : null;
  const consent = `${audience} sees your exact spot while the app is open. It switches off at ${until}.`;
  return (
    <section className="liveLocation" aria-label="Share your location" aria-busy={stopping}>
      <h3>Share your location</h3>
      {!view.live ? <p className="liveLocation__muted">You can share your location on the night.</p> : (
        <>
          {watching ? <p>{audience} can see where you are until {until}.</p>
            : unnamed ? <p role="status">Couldn’t load the plan’s name, so you can’t share yet. Trying again.</p>
            : paused ? canResume ? <p>Your last spot may still show. {consent}</p> : null
              : <p className="liveLocation__muted">{consent}</p>}
          {statusLine}
          <div className="liveLocation__actions">
            {watching || paused ? (
              <>
                {canResume && !unnamed ? <Button variant="secondary" disabled={stopping} onClick={start}>Resume sharing</Button> : null}
                <Button variant={paused ? "ghost" : "secondary"} disabled={stopping} onClick={() => void stop()}>{stopping ? "Stopping" : "Stop sharing"}</Button>
              </>
            ) : !unnamed && status !== "ended" && status !== "unsupported" ? (
              <Button variant="secondary" disabled={stopping} onClick={start}>{stopping ? "Stopping" : status === "denied" ? "Try again" : "Share my location"}</Button>
            ) : null}
          </div>
          {onMap ? null : view.people.length ? (
            <>
              <p className="liveLocation__muted">Sharing now</p>
              <ul className="liveLocation__people">
                {view.people.map((person) => {
                  const seen = lastSeen(person.updatedAt, at);
                  return <li key={person.memberId}>{person.name}{seen ? <span className="liveLocation__muted">, {seen}</span> : null}</li>;
                })}
              </ul>
              <Link className="liveLocation__link" href="/map?src=plan#crew" prefetch={false}
                onClick={() => {
                  if (view.endsAt) rememberLiveLocationNight({ planId, via, endsAt: view.endsAt });
                }}>See friends on the map</Link>
            </>
          ) : <p className="liveLocation__muted">Nobody else is sharing yet.</p>}
        </>
      )}
      {problem}
    </section>
  );
}
