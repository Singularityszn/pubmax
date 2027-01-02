"use client";

import { Bus, Footprints, TrainFront } from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";

import { useFocusHandoff } from "@/components/ui/useFocusHandoff";
import {
  formatLegFare,
  legOptionName,
  legOptionsSourceNote,
  legWalkSummary,
  type LegDeparture,
  type LegOption,
  type LegOptionsResponse,
} from "@/lib/legOptions";
import {
  readLegRouteOnMap,
  showLegRouteOnMap,
  subscribeLegRouteOnMap,
  type NightDirectionsLeg,
} from "@/lib/legRouteOnMap";
import { nativePlatform } from "@/lib/nativePlatform";
import { venueDirectionsUrl } from "@/lib/venueJourney";
import "./nightWaysThere.css";

// The walk, the tube and the bus from this stop to the next, each with its
// time, TfL's fare (or "Fare not listed") and the fastest and the cheapest
// marked (lib/legOptions.ts, GET /api/leg-options). It asks TfL when Directions
// opens it, never before. The walk is drawn first, and a tap on another way
// draws that one (lib/legRouteOnMap.ts). Both ends are pubs on the plan, so no
// location leaves the device. Before the plan starts, TfL is asked for leaving
// at the start time.

type Ask =
  | { state: "loading" }
  | { state: "ready"; options: LegOption[]; departure: LegDeparture | null }
  | { state: "none" }
  | { state: "failed" };

function legQuery({ from, to, departAt }: NightDirectionsLeg, now: number): string {
  const leg = `from=${from.lat.toFixed(5)},${from.lng.toFixed(5)}&to=${to.lat.toFixed(5)},${to.lng.toFixed(5)}`;
  const at = departAt ? Date.parse(departAt) : Number.NaN;
  return Number.isFinite(at) && at > now ? `${leg}&depart=${encodeURIComponent(new Date(at).toISOString())}` : leg;
}

function OptionIcon({ option }: { option: LegOption }) {
  if (option.kind === "walk") return <Footprints size={20} aria-hidden="true" />;
  if (option.parts.some((part) => part.mode === "bus") && !option.parts.some((part) => part.mode !== "bus" && part.mode !== "walking")) {
    return <Bus size={20} aria-hidden="true" />;
  }
  return <TrainFront size={20} aria-hidden="true" />;
}

/** The walk, or the fastest way when TfL plans no walk. An estimate has no street path to draw. */
function firstShown(options: readonly LegOption[]): LegOption | undefined {
  const drawn = options.filter((option) => !option.estimate);
  return drawn.find((option) => option.kind === "walk") ?? drawn.find((option) => option.fastest) ?? drawn[0];
}

export default function NightWaysThere({ leg }: { leg: NightDirectionsLeg }) {
  const { legKey } = leg;
  const [ask, setAsk] = useState<Ask>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);
  const onMap = useSyncExternalStore(subscribeLegRouteOnMap, readLegRouteOnMap, () => null);
  const { targetRef, press } = useFocusHandoff<HTMLDivElement>();

  // Leaving takes the question back, so a late answer draws nothing.
  useEffect(() => {
    const controller = new AbortController();
    const settle = (next: Ask) => {
      if (!controller.signal.aborted) setAsk(next);
    };
    fetch(`/api/leg-options?${legQuery(leg, Date.now())}`, { signal: controller.signal, cache: "no-store" })
      .then((response) => (response.ok ? (response.json() as Promise<LegOptionsResponse>) : null))
      .then((body) => {
        if (controller.signal.aborted) return;
        if (!body) return settle({ state: "failed" });
        if (body.status !== "ok" || body.options.length === 0) return settle({ state: "none" });
        settle({ state: "ready", options: body.options, departure: body.departure ?? null });
        const option = firstShown(body.options);
        if (option && readLegRouteOnMap()?.legKey !== legKey) showLegRouteOnMap({ legKey, option });
      })
      .catch(() => settle({ state: "failed" }));
    return () => controller.abort();
  }, [attempt, leg, legKey]);

  const choose = (option: LegOption) => {
    const shown = onMap?.legKey === legKey && onMap.option.id === option.id;
    showLegRouteOnMap(shown ? null : { legKey, option });
  };
  const nothingDrawn = ask.state === "none" || ask.state === "failed" || (ask.state === "ready" && !firstShown(ask.options));

  return (
    <div ref={targetRef} tabIndex={-1} className="nightWays" data-testid="night-ways-there">
      {ask.state === "loading" ? <p className="nightWays__note" role="status">Asking TfL…</p> : null}
      {ask.state === "none" ? (
        <p className="nightWays__note" role="status">No TfL route for this part.</p>
      ) : null}
      {ask.state === "failed" ? (
        <p className="nightWays__note" role="status">
          Couldn&apos;t reach TfL.{" "}
          <button type="button" className="nightWays__retry" onClick={(event) => press(event, () => {
            setAsk({ state: "loading" });
            setAttempt((count) => count + 1);
          })}>
            Ask again
          </button>
        </p>
      ) : null}
      {ask.state === "ready" ? (
        <ul className="nightWays__list" aria-label="Ways to get to the next stop">
          {ask.options.map((option) => {
            const shown = onMap?.legKey === legKey && onMap.option.id === option.id;
            const name = legOptionName(option);
            const fare = formatLegFare(option.farePence);
            const fareText = option.fareLevel ? `${fare} ${option.fareLevel.toLowerCase().replace(/\s+/g, "-")}` : fare;
            const walk = legWalkSummary(option);
            const marks = [option.fastest ? "Fastest" : null, option.cheapest ? "Cheapest" : null].filter(Boolean);
            const row = (
              <>
                <OptionIcon option={option} />
                <span className="nightWays__name">
                  {name}
                  {option.estimate ? <small>Straight-line estimate</small> : null}
                </span>
                {walk ? <span className="nightWays__walk">{walk}</span> : null}
                <span className="nightWays__time">
                  {option.estimate ? "~" : ""}
                  {option.minutes} min
                </span>
                <span className="nightWays__fare">{fareText}</span>
                {marks.length ? (
                  <span className="nightWays__marks">
                    {option.fastest ? <span className="nightWays__mark">Fastest</span> : null}
                    {option.cheapest ? <span className="nightWays__mark nightWays__mark--cheap">Cheapest</span> : null}
                  </span>
                ) : null}
              </>
            );
            // An estimate has no street path, so there is nothing to show on the map.
            if (option.estimate) return <li key={option.id} className="nightWays__option nightWays__option--still">{row}</li>;
            return (
              <li key={option.id}>
                <button
                  type="button"
                  className="nightWays__option"
                  aria-pressed={shown}
                  aria-label={`${name}, ${option.minutes} min, ${fareText}${walk ? `, ${walk}` : ""}${
                    marks.length ? `, ${marks.join(" and ").toLowerCase()}` : ""
                  }${shown ? ", on the map" : ", show on the map"}`}
                  onClick={() => choose(option)}
                >
                  {row}
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
      {ask.state === "ready" ? (
        <p className="nightWays__source">{legOptionsSourceNote(ask.departure, ask.options)}</p>
      ) : null}
      {nothingDrawn ? (
        <a className="nightWays__away" href={venueDirectionsUrl(leg.to, null, { mode: "walking", platform: nativePlatform() })} target="_blank" rel="noreferrer">
          Open in a maps app
        </a>
      ) : null}
    </div>
  );
}
