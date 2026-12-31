"use client";

import type { Route } from "next";
import { useId, useState } from "react";

import StartPlanLink from "@/components/plan/StartPlanLink";
import { Button } from "@/components/ui/button";
import { RowList, RowListItem } from "@/components/ui/row-list";
import type { CityId } from "@/lib/cities";
import { lineReach, lineStretch, type LineCrawlStop } from "@/lib/lineCrawls";
import { MAX_PLAN_STOP_COUNT } from "@/lib/planStopCount";
import { formatPrice } from "@/lib/venues";

/** The stretch of a line a night covers: its stops, what a pint at each costs, and the door to the planner. */
export default function LineCrawlPicker({ lineName, city, routes, stops, start }: {
  lineName: string; city: CityId; routes: readonly (readonly number[])[]; stops: readonly LineCrawlStop[]; start: { from: number; to: number };
}) {
  const [{ from, to }, setStretch] = useState(start);
  const id = useId();
  const stretch = lineStretch(routes, from, to) ?? [from];
  const reach = lineReach(routes, from);
  const names = stops.map(({ name }, position) => ({ name, position })).sort((a, b) => a.name.localeCompare(b.name));
  const pubs = stretch.flatMap((position) => {
    const stop = stops[position];
    return stop?.pub ? [{ ...stop.pub, stop: stop.name }] : [];
  });
  const cost = formatPrice(pubs.reduce((sum, { price }) => sum + price, 0));

  function startAt(next: number) {
    const reachable = lineReach(routes, next);
    // The finish stays where a direct train still goes there. Otherwise take a short ride from the new start.
    const route = routes.find((stations) => stations.includes(next)) ?? [next];
    const at = route.indexOf(next);
    const fallback = route[at + 4] ?? route[Math.max(0, at - 4)] ?? next;
    setStretch({ from: next, to: to !== next && reachable.has(to) ? to : fallback });
  }

  return (
    <section aria-label="Your crawl">
      <div className="lineCrawlPicker">
        <label htmlFor={`${id}-from`}>Start at
          <select id={`${id}-from`} value={from} onChange={(event) => startAt(Number(event.target.value))}>
            {names.map(({ name, position }) => <option key={position} value={position}>{name}</option>)}
          </select>
        </label>
        <label htmlFor={`${id}-to`}>Finish at
          <select id={`${id}-to`} value={to} onChange={(event) => setStretch({ from, to: Number(event.target.value) })}>
            {names.filter(({ position }) => position !== from && reach.has(position))
              .map(({ name, position }) => <option key={position} value={position}>{name}</option>)}
          </select>
        </label>
      </div>
      <p className="lineCrawlCost" role="status">
        {pubs.length === 0 ? "No recent listed pint near these stops. Try another stretch."
          : pubs.length > MAX_PLAN_STOP_COUNT ? `${pubs.length} pubs, ${cost} for one pint at each. A plan holds ${MAX_PLAN_STOP_COUNT}, so pick a shorter stretch.`
          : `${pubs.length} ${pubs.length === 1 ? "pub" : "pubs"} along ${stretch.length} stops, ${cost} for one pint at each.`}
      </p>
      {pubs.length > 0 && pubs.length <= MAX_PLAN_STOP_COUNT && (
        <Button asChild>
          <StartPlanLink stops={pubs.map((pub) => ({ id: pub.id, name: pub.name }))} city={city} draftTitle={`${lineName} pub crawl`}>Plan this crawl</StartPlanLink>
        </Button>
      )}
      <RowList label={`${lineName} crawl stops`} className="listingRead lineCrawlStops">
        {pubs.map((pub, index) => (
          <RowListItem
            key={pub.id}
            lead={index + 1}
            href={`/pubs/${encodeURIComponent(pub.id)}` as Route}
            title={pub.name}
            meta={`${pub.stop}. ${pub.detail}`}
            trailing={formatPrice(pub.price)}
          />
        ))}
      </RowList>
    </section>
  );
}
