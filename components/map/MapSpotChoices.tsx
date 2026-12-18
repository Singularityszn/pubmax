"use client";

import { useState } from "react";
import { useSavedChoiceOwner } from "@/components/auth/useSavedChoiceOwner";
import { Button } from "@/components/ui/button";
import type { CityId } from "@/lib/cities";
import { mapLocationWasExposed } from "@/lib/mapLocationExposure";
import { readMapSpots, saveMapSpots, type MapSpot } from "@/lib/mapSpots";
import type { MapViewportSnapshot } from "@/lib/mobileShell";

export type MapSpotChoicesProps = {
  cityId: CityId;
  candidate: MapViewportSnapshot | null;
  onReturn: (view: MapViewportSnapshot) => void;
  onSaved: () => void;
};

export default function MapSpotChoices(props: MapSpotChoicesProps) {
  const { owner, signedOut, deviceOwner, revision, isCurrent } = useSavedChoiceOwner();
  if (!owner && (!signedOut || deviceOwner)) return null;
  return <SpotList key={`${owner}:${props.cityId}:${revision}`} {...props} owner={owner} isCurrent={isCurrent} />;
}

function SpotList({ owner, cityId, candidate, onReturn, onSaved, isCurrent }: MapSpotChoicesProps & {
  owner: string | null;
  isCurrent: () => boolean;
}) {
  const [spots, setSpots] = useState(() => readMapSpots(owner, cityId));
  const [name, setName] = useState("");
  const [message, setMessage] = useState("");
  if (!candidate && !spots.length && !message) return null;

  function update(next: MapSpot[], success: string) {
    if (!isCurrent() || !saveMapSpots(owner, cityId, next)) {
      setMessage("Could not change your spots. Check your browser storage.");
      return false;
    }
    setSpots(next);
    setMessage(success);
    return true;
  }

  return (
    <section className="chooseAreaSearch" aria-label="Marked spots">
      {candidate ? (
        <form className="chooseAreaSearch" onSubmit={(event) => {
          event.preventDefault();
          const label = name.trim();
          if (!label || !isCurrent() || mapLocationWasExposed()) return;
          const current = readMapSpots(owner, cityId);
          if (current.some((spot) => spot.name.toLowerCase() === label.toLowerCase())) {
            setMessage("That name is taken. Choose another.");
            return;
          }
          if (update([{ name: label, view: candidate }, ...current], "Spot saved. Find it in Choose an area.")) {
            setName("");
            onSaved();
          }
        }}>
          <label htmlFor="map-spot-name">Name this spot</label>
          <input id="map-spot-name" value={name} maxLength={60} placeholder="Friday meet-up"
            autoComplete="off" onChange={(event) => setName(event.target.value)} />
          <p className="chooseAreaNote">{owner
            ? "Save the exact map centre for your account on this device."
            : "Save the exact map centre in this tab until you close it."}</p>
          <Button type="submit" disabled={!name.trim()}>Save spot</Button>
        </form>
      ) : null}
      {message ? <p role="status" className="chooseAreaNote">{message}</p> : null}
      {spots.length ? <h3 className="chooseAreaSectionTitle">Marked spots</h3> : null}
      {spots.map((spot) => (
        <div key={spot.name} className="mapSpotRow">
          <button className="chooseAreaRow" type="button" onClick={() => {
            if (isCurrent()) onReturn(spot.view);
          }}>{spot.name}</button>
          <Button variant="ghost" type="button" aria-label={`Remove ${spot.name}`} onClick={() => {
            if (isCurrent()) update(readMapSpots(owner, cityId).filter((s) => s.name !== spot.name), "Spot removed.");
          }}>Remove</Button>
        </div>
      ))}
    </section>
  );
}
