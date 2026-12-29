"use client";

// The crew's live dots on the main map: group overlapping dots for members who chose to share
// tonight, read from the private Plan route. The reader's own dot is the
// map's reader position, so it is never drawn twice. Nothing is cached.

import { useEffect, useState } from "react";
import { ICON_SIZE } from "@/lib/iconScale";
import { UsersRound } from "lucide-react";
import { createPortal } from "react-dom";
import type * as maplibregl from "maplibre-gl";

import { Button } from "@/components/ui/button";
import { authAvatarInitials } from "@/lib/authAvatarInitials";
import { readProviderAccountSignal } from "@/lib/authProviderRevision";
import { forgetLiveLocationNight, type LiveLocationNight } from "@/lib/liveLocationNight";
import { parsePlanLiveLocationView, type PlanLiveLocationPerson } from "@/lib/planLiveLocation";
import { liveLocationRequest, reconcileLiveLocationShare } from "@/lib/planLiveLocationShare";

import CrewMapPicker, { ageLabel, type CrewFocus } from "./CrewMapPicker";
import CrewDialog from "./CrewDialog";
import "./crewLiveLocation.css";

const POLL_MS = 15_000;
const READ_DEADLINE_MS = 8_000;

function useCrewPositions(night: LiveLocationNight) {
  const [people, setPeople] = useState<PlanLiveLocationPerson[] | "failed" | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const ownerSignal = readProviderAccountSignal();
    let activeRead: AbortController | null = null;
    const expire = () => forgetLiveLocationNight(night.planId);
    const endsAt = Date.parse(night.endsAt);
    let expiry = window.setTimeout(expire, endsAt - Date.now());
    const read = async () => {
      if (controller.signal.aborted || ownerSignal.aborted) return;
      activeRead?.abort();
      if (document.visibilityState === "hidden") {
        activeRead = null;
        setPeople(null);
        return;
      }
      const request = new AbortController();
      activeRead = request;
      const abort = () => request.abort();
      controller.signal.addEventListener("abort", abort, { once: true });
      const deadline = window.setTimeout(abort, READ_DEADLINE_MS);
      try {
        const response = await liveLocationRequest(night, "GET", undefined, request.signal);
        const view = response.ok ? parsePlanLiveLocationView(await response.json()) : null;
        if (activeRead !== request || request.signal.aborted || controller.signal.aborted || ownerSignal.aborted) return;
        if (view) reconcileLiveLocationShare(night, view);
        const until = view?.endsAt ? Math.min(endsAt, Date.parse(view.endsAt)) : 0;
        if (response.status === 404 || (view && (!view.live || until <= Date.now()))) {
          expire();
          return;
        }
        if (view) {
          window.clearTimeout(expiry);
          expiry = window.setTimeout(expire, until - Date.now());
        }
        // An unreadable answer clears the dots rather than leave stale ones up.
        setPeople(view?.people ?? "failed");
      } catch {
        if (activeRead === request && !controller.signal.aborted && !ownerSignal.aborted) setPeople("failed");
      } finally {
        window.clearTimeout(deadline);
        controller.signal.removeEventListener("abort", abort);
      }
    };
    queueMicrotask(() => void read());
    const poll = window.setInterval(() => void read(), POLL_MS);
    document.addEventListener("visibilitychange", read);
    return () => {
      controller.abort();
      window.clearInterval(poll);
      window.clearTimeout(expiry);
      document.removeEventListener("visibilitychange", read);
    };
  }, [night]);
  return people;
}

/** Re-render on every camera frame so each dot stays on its spot. */
function useCameraFrame(map: maplibregl.Map): number {
  const [frame, setFrame] = useState(0);
  useEffect(() => {
    let pending = 0;
    const onMove = () => {
      if (pending) return;
      pending = window.requestAnimationFrame(() => {
        pending = 0;
        setFrame((value) => value + 1);
      });
    };
    map.on("move", onMove);
    map.on("resize", onMove);
    return () => {
      map.off("move", onMove);
      map.off("resize", onMove);
      if (pending) window.cancelAnimationFrame(pending);
    };
  }, [map]);
  return frame;
}

type Marker = { x: number; y: number; members: PlanLiveLocationPerson[] };

function projectCrew(map: maplibregl.Map, people: PlanLiveLocationPerson[]) {
  const { width, height } = map.getContainer().getBoundingClientRect();
  const markers: Marker[] = [];
  for (const person of people) {
    const { x, y } = map.project([person.longitude, person.latitude]);
    if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x > width || y > height) continue;
    // Reserve the full 120px name label below the dot, including the age.
    const near = markers.find((pin) => Math.abs(pin.x - x) < 120 && Math.abs(pin.y - y) < 60);
    if (near) near.members.push(person);
    else markers.push({ x, y, members: [person] });
  }
  return markers;
}

function CrewGroup({ marker, now }: { marker: Marker; now: number }) {
  const [open, setOpen] = useState(false);
  const { members, x, y } = marker;
  const names = members.map((member) => member.name).join(", ");
  const stale = members.every((member) => ageLabel(member, now));
  return (
    <>
      <button className="crewLive__group" data-stale={stale || undefined} type="button" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}
        aria-label={`Show ${members.length} crew members: ${names}`}
        style={{ transform: `translate(${Math.round(x)}px, ${Math.round(y)}px)` }}>
        <UsersRound size={ICON_SIZE.inline} aria-hidden="true" /> {members.length}
      </button>
      {open && <CrewDialog label="Crew locations" onDismiss={() => setOpen(false)}>
        <ul>{members.map((member) => {
          const age = ageLabel(member, now);
          return <li key={member.memberId}><b>{member.name}</b><span>{age ? `Last seen ${age}` : "Sharing live"}</span></li>;
        })}</ul>
        <Button type="button" variant="secondary" onClick={() => setOpen(false)}>Close</Button>
      </CrewDialog>}
    </>
  );
}

export default function CrewLiveLocationLayer({ map, night, onCrewFocus }: {
  map: maplibregl.Map; night: LiveLocationNight; onCrewFocus?: CrewFocus;
}) {
  const [requested, setRequested] = useState(() => window.location.hash === "#crew");
  const positions = useCrewPositions(night);
  const people = positions === "failed" ? null : positions;
  const frame = useCameraFrame(map);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  if (!people?.length && !requested) return null;
  return createPortal(
    <div className="crewLive" data-frame={frame}>
      {requested && onCrewFocus && <CrewMapPicker failed={positions === "failed"} people={people} now={now} map={map} night={night} onCrewFocus={onCrewFocus} onDismiss={() => setRequested(false)} />}
      {people && projectCrew(map, people).map((point) => {
        const person = point.members[0]!;
        if (point.members.length > 1) return <CrewGroup key={person.memberId} marker={point} now={now} />;
        const age = ageLabel(person, now);
        const label = age ? `${person.name}, last seen ${age}` : `${person.name}, sharing live`;
        return (
          <div
            key={person.memberId}
            className={`crewLive__mate${age ? " crewLive__mate--stale" : ""}`}
            style={{ transform: `translate(${Math.round(point.x)}px, ${Math.round(point.y)}px)` }}
            role="img"
            aria-label={label}
            title={label}
          >
            <span className="crewLive__dot" aria-hidden="true">{authAvatarInitials(person.name)}</span>
            <span className="crewLive__name" aria-hidden="true"><span>{person.name}</span>{age && `· ${age}`}</span>
          </div>
        );
      })}
    </div>,
    // MapLibre handles clicks inside its canvas container as taps on the map.
    map.getContainer(),
  );
}
