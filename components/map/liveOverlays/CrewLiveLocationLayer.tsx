"use client";

// Friends on the main map, each as a Pal: one button for those who overlap, for members who chose to share
// tonight, read from the private Plan route. The reader's own dot is the
// map's reader position, so it is never drawn twice. Nothing is cached.

import { useEffect, useState } from "react";
import { UsersRound } from "lucide-react";
import { createPortal } from "react-dom";
import type * as maplibregl from "maplibre-gl";

import { Button } from "@/components/ui/button";
import { ICON_SIZE } from "@/lib/iconScale";
import type { LiveLocationNight } from "@/lib/liveLocationNight";
import { useMapCameraSlot } from "@/lib/mapCameraSlot";
import type { PlanLiveLocationPerson } from "@/lib/planLiveLocation";
import { refreshLiveLocationFeed, useLiveLocationFeed } from "@/lib/planLiveLocationFeed";

import CrewMapPicker, { ageLabel, type CrewFocus } from "./CrewMapPicker";
import CrewDialog from "./CrewDialog";
import FriendPal, { friendFirstName } from "./FriendPal";
import "./crewLiveLocation.css";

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
    // Reserve the full 120px name label below the Pal, including the age.
    const near = markers.find((pin) => Math.abs(pin.x - x) < 120 && Math.abs(pin.y - y) < 72);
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
        aria-label={`Show ${members.length} friends: ${names}`}
        style={{ transform: `translate(${Math.round(x)}px, ${Math.round(y)}px)` }}>
        {members.slice(0, 3).map((member) => <FriendPal key={member.memberId} person={member} />)}{members.length > 3 ? <b>{`+${members.length - 3}`}</b> : null}
      </button>
      {open && <CrewDialog label="Friends here" onDismiss={() => setOpen(false)}>
        <ul>{members.map((member) => {
          const age = ageLabel(member, now);
          return <li key={member.memberId}><FriendPal person={member} /><b>{member.name}</b><span>{age ? `Last seen ${age}` : "Sharing live"}</span></li>;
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
  // The dialog waits for its own first answer. Anyone who stopped just before it opened is not in it.
  const [since, setSince] = useState(0);
  const [over, setOver] = useState(false);
  const feed = useLiveLocationFeed(over ? null : night);
  if (feed.gone && !over) setOver(true);
  const people = feed.view?.live && feed.fresh && !feed.failed ? feed.view.people : null;
  const slot = useMapCameraSlot(people !== null && onCrewFocus !== undefined);
  const frame = useCameraFrame(map);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  if (over || (!people && !requested)) return null;
  const door = people && onCrewFocus ? (
    <button type="button" className="mapRecenterBtn crewLive__door" aria-haspopup="dialog" onClick={() => {
      setSince(refreshLiveLocationFeed(night));
      setRequested(true);
    }}>
      <UsersRound size={ICON_SIZE.inline} aria-hidden="true" /> Friends{people.length ? ` ${people.length}` : ""}
    </button>
  ) : null;
  return <>{door && slot ? createPortal(door, slot) : null}{createPortal(
    <div className="crewLive" data-frame={frame}>
      {requested && onCrewFocus && <CrewMapPicker failed={feed.failed} title={feed.view?.title} people={feed.answer >= since ? people : null} now={now} map={map} night={night} onCrewFocus={onCrewFocus} onDismiss={() => setRequested(false)} />}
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
            <FriendPal person={person} />
            <span className="crewLive__name" aria-hidden="true"><span>{friendFirstName(person.name)}</span>{age && `· ${age}`}</span>
          </div>
        );
      })}
    </div>,
    // MapLibre handles clicks inside its canvas container as taps on the map.
    map.getContainer(),
  )}</>;
}
