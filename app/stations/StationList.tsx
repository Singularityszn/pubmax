"use client";

import Link from "next/link";
import { useId, useState } from "react";

type StationLink = { name: string; zone: number; slug: string };

function StationLinks({ stations }: { stations: StationLink[] }) {
  return <ul className="stationLinks">
    {stations.map(({ name, slug, zone }) => <li key={slug}>
      <Link prefetch={false} href={`/stations/${slug}`}>{name}<span>Zone {zone}</span></Link>
    </li>)}
  </ul>;
}

export default function StationList({ stations }: { stations: StationLink[] }) {
  const [query, setQuery] = useState("");
  const searchId = useId();
  const needle = query.trim().toLocaleLowerCase("en-GB");
  const matching = stations.filter(({ name }) => name.toLocaleLowerCase("en-GB").includes(needle));
  // Native disclosures keep every destination reachable without JavaScript.
  const groups = new Map<string, StationLink[]>();
  if (!needle) {
    for (const station of stations) {
      const initial = station.name.charAt(0).toUpperCase();
      const group = groups.get(initial);
      if (group) group.push(station);
      else groups.set(initial, [station]);
    }
  }
  return <div className="listingRead">
    <div className="stationSearch">
      <label htmlFor={searchId}>Find a station</label>
      <input id={searchId} type="search" value={query} placeholder="Station name"
        onChange={(event) => setQuery(event.target.value)} />
    </div>
    {!matching.length ? <p>No stations match this search.</p> : needle ?
      <StationLinks stations={matching} /> :
      Array.from(groups, ([initial, group]) => <details key={initial} className="stationGroup">
        <summary>{initial} <span>{group.length} {group.length === 1 ? "station" : "stations"}</span></summary>
        <StationLinks stations={group} />
      </details>)}
  </div>;
}
