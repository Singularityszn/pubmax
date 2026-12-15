"use client";

import Link from "next/link";
import { useId, useState } from "react";
import { stationLabels, stationQuery } from "@/lib/stationSearch";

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
  const { needle, nearby } = stationQuery(query);
  const searching = !!query.trim();
  const matching = searching && needle
    ? stations.filter(({ name }) => stationLabels(name).some(label => label.includes(needle)))
    : [];
  // Native disclosures keep every destination reachable without JavaScript.
  const groups = new Map<string, StationLink[]>();
  if (!searching) {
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
    {nearby ? <Link className="listingLink" prefetch={false} href="/near">Find a pint near me</Link> :
      searching && !matching.length ? <p>No stations match this search. Try a shorter name.</p> : searching ?
      <StationLinks stations={matching} /> :
      Array.from(groups, ([initial, group]) => <details key={initial} className="stationGroup">
        <summary>{initial} <span>{group.length} {group.length === 1 ? "station" : "stations"}</span></summary>
        <StationLinks stations={group} />
      </details>)}
  </div>;
}
