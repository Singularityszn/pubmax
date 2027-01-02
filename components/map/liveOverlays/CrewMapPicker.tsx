"use client";

import type { Map as LiveMap } from "maplibre-gl";
import { useEffect, useState } from "react";

import CrewDialog from "./CrewDialog";
import FriendPal from "./FriendPal";
import PlanLiveLocation from "@/components/plan/PlanLiveLocation";
import { Button } from "@/components/ui/button";
import type { LiveLocationNight } from "@/lib/liveLocationNight";
import { readProviderAccountRevision } from "@/lib/authProviderRevision";
import { markMapLocationExposure } from "@/lib/mapLocationExposure";
import { PLAN_HTTP_ONLY_SESSION } from "@/lib/planSessionCapability";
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

export default function CrewMapPicker({ people, title, failed, now, map, night, onCrewFocus, onDismiss }: {
  people: PlanLiveLocationPerson[] | null;
  title?: string;
  failed: boolean;
  now: number;
  map: LiveMap;
  night: LiveLocationNight;
  onCrewFocus: CrewFocus;
  onDismiss: () => void;
}) {
  const [problem, setProblem] = useState(false);
  useEffect(() => {
    history.replaceState(history.state, "", location.pathname + location.search);
  }, []);

  function show(members: PlanLiveLocationPerson[]) {
    const camera = crewCamera(map, members);
    if (!camera) {
      setProblem(true);
      return;
    }
    markMapLocationExposure();
    onCrewFocus(camera);
    onDismiss();
  }

  return (
    <CrewDialog label="Find your friends" picker onDismiss={onDismiss}>
      {title ? <p className="crewLive__plan">{title}</p> : null}
      {failed ? <p role="status">Couldn’t load locations. Trying again.</p> : !people ? <p role="status">Checking who’s sharing…</p> : !people.length ? <p role="status">Nobody else is sharing yet.</p> : (
        <>
          <ul>{people.map((member) => {
            const age = ageLabel(member, now);
            return (
              <li key={member.memberId}>
                <FriendPal person={member} />
                <div><b>{member.name}</b><span>{age ? `Last seen ${age}` : "Sharing live"}</span></div>
                <Button variant="secondary" aria-label={`Show ${member.name} on the map`} onClick={() => show([member])}>Show</Button>
              </li>
            );
          })}</ul>
          {people.length > 1 && <Button onClick={() => show(people)}>Show everyone</Button>}
        </>
      )}
      {problem && <p role="alert">Not on this map.</p>}
      <PlanLiveLocation onMap ownerKey={`map:${readProviderAccountRevision()}`}
        seat={{ planId: night.planId, via: night.via, ...(night.via === "plan" ? { memberToken: PLAN_HTTP_ONLY_SESSION } : {}) }} />
      <Button variant="ghost" onClick={onDismiss}>Close</Button>
    </CrewDialog>
  );
}
