"use client";

import type { Map as LiveMap } from "maplibre-gl";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { readLiveLocationNight, type LiveLocationNight } from "@/lib/liveLocationNight";
import { markMapLocationExposure } from "@/lib/mapLocationExposure";
import { LIVE_LOCATION_STALE_MS, type PlanLiveLocationPerson } from "@/lib/planLiveLocation";

export type CrewFocus = (camera: { center: [number, number]; zoom: number }) => void;

export function ageLabel(person: PlanLiveLocationPerson, now: number): string | null {
  const age = now - Date.parse(person.updatedAt);
  return age >= LIVE_LOCATION_STALE_MS ? `${Math.max(1, Math.round(age / 60_000))} min ago` : null;
}

function crewCamera(map: LiveMap, people: PlanLiveLocationPerson[]) {
  const bounds = map.getMaxBounds();
  if (bounds && people.some((person) => !bounds.contains([person.longitude, person.latitude]))) return null;
  const lng = people.map((person) => person.longitude);
  const lat = people.map((person) => person.latitude);
  const { width, height } = map.getContainer().getBoundingClientRect();
  // The camera lane releases opening padding before the move. Leave room for
  // the name tags, the phone dock and the lower edge of the tilted map.
  const side = Math.min(width / 4, 88);
  const vertical = Math.min(height * 0.38, 270);
  const camera = map.cameraForBounds([
    [Math.min(...lng), Math.min(...lat)], [Math.max(...lng), Math.max(...lat)],
  ], {
    absolutePadding: true, bearing: map.getBearing(), maxZoom: 16,
    padding: { left: side, right: side, top: vertical, bottom: vertical },
  });
  if (!camera?.center || camera.zoom === undefined) return null;
  const center = camera.center;
  const point: [number, number] = Array.isArray(center) ? center
    : "lng" in center ? [center.lng, center.lat] : [center.lon, center.lat];
  return { center: point, zoom: camera.zoom };
}

export default function CrewMapPicker({ people, failed, now, map, night, onCrewFocus, onDismiss }: {
  people: PlanLiveLocationPerson[] | null;
  failed: boolean;
  now: number;
  map: LiveMap;
  night: LiveLocationNight;
  onCrewFocus: CrewFocus;
  onDismiss: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [problem, setProblem] = useState(false);
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    history.replaceState(history.state, "", location.pathname + location.search);
    element.showModal();
    return () => element.close();
  }, []);

  function show(members: PlanLiveLocationPerson[]) {
    const current = readLiveLocationNight();
    const camera = crewCamera(map, members);
    if (!camera || current?.planId !== night.planId || current.via !== night.via) {
      setProblem(true);
      return;
    }
    markMapLocationExposure();
    onCrewFocus(camera);
    onDismiss();
  }

  return (
    <dialog className="crewLive__people crewLive__picker" ref={dialog} onCancel={onDismiss} aria-label="Find your crew">
      <strong>Find your crew</strong>
      {failed ? <p role="status">Couldn’t check who’s sharing. We’ll try again.</p> : !people ? <p role="status">Checking who’s sharing…</p> : !people.length ? <p role="status">No locations to show.</p> : (
        <>
          <ul>{people.map((member) => {
            const age = ageLabel(member, now);
            return (
              <li key={member.memberId}>
                <div><b>{member.name}</b><span>{age ? `Last seen ${age}` : "Sharing live"}</span></div>
                <Button variant="secondary" aria-label={`Show ${member.name} on the map`} onClick={() => show([member])}>Show</Button>
              </li>
            );
          })}</ul>
          {people.length > 1 && <Button onClick={() => show(people)}>Show everyone</Button>}
        </>
      )}
      {problem && <p role="alert">We can’t show that on this map.</p>}
      <Button variant="ghost" onClick={onDismiss}>Close</Button>
    </dialog>
  );
}
