"use client";

// The crew's live dots on the main map: group overlapping dots for members who chose to share
// tonight, read from the private Plan route. The reader's own dot is the
// map's reader position, so it is never drawn twice. Nothing is cached.

import { useEffect, useState } from "react";
import { UsersRound } from "lucide-react";
import { createPortal } from "react-dom";
import type * as maplibregl from "maplibre-gl";

import { Button } from "@/components/ui/button";
import { authAvatarInitials } from "@/lib/authAvatarInitials";
import { readProviderAccountSignal } from "@/lib/authProviderRevision";
import { forgetLiveLocationNight, type LiveLocationNight } from "@/lib/liveLocationNight";
import { LIVE_LOCATION_STALE_MS, parsePlanLiveLocationView, type PlanLiveLocationPerson } from "@/lib/planLiveLocation";
import { liveLocationRequest, reconcileLiveLocationShare } from "@/lib/planLiveLocationShare";

import CrewDialog from "./CrewDialog";
import "./crewLiveLocation.css";

const POLL_MS = 15_000;
const READ_DEADLINE_MS = 8_000;

function useCrewPositions(night: LiveLocationNight): PlanLiveLocationPerson[] {
  const [people, setPeople] = useState<PlanLiveLocationPerson[]>([]);
  useEffect(() => {
    const controller = new AbortController();
    const ownerSignal = readProviderAccountSignal();
    let activeRead: AbortController | null = null;
    const read = async () => {
      if (controller.signal.aborted || ownerSignal.aborted) return;
      activeRead?.abort();
      if (document.visibilityState === "hidden") {
        activeRead = null;
        setPeople([]);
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
        if (response.status === 404 || (view && !view.live)) {
          forgetLiveLocationNight(night.planId);
          return;
        }
        // An unreadable answer clears the dots rather than leave stale ones up.
        setPeople(view?.people ?? []);
      } catch {
        if (activeRead === request && !controller.signal.aborted && !ownerSignal.aborted) setPeople([]);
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

function ageLabel(person: PlanLiveLocationPerson, now: number): string | null {
  const age = now - Date.parse(person.updatedAt);
  return age >= LIVE_LOCATION_STALE_MS ? `${Math.max(1, Math.round(age / 60_000))} min ago` : null;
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
        <UsersRound size={17} aria-hidden="true" /> {members.length}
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

export default function CrewLiveLocationLayer({ map, night }: { map: maplibregl.Map; night: LiveLocationNight }) {
  const people = useCrewPositions(night);
  const frame = useCameraFrame(map);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  if (!people.length) return null;
  return createPortal(
    <div className="crewLive" data-frame={frame}>
      {projectCrew(map, people).map((point) => {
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
            <span className="crewLive__name" aria-hidden="true">{age ? `${person.name} · ${age}` : person.name}</span>
          </div>
        );
      })}
    </div>,
    // MapLibre handles clicks inside its canvas container as taps on the map.
    map.getContainer(),
  );
}
