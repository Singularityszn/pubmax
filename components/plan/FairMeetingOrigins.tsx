"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "@/components/auth/authContext";
import type { GroupPrefsOverlap } from "@/lib/groupPrefs";
import { getNightAreasForCity, type NightArea } from "@/lib/nightAreas";
import type { PlanStopDTO } from "@/lib/plan";
import type { Venue } from "@/lib/venues";
import { usesLondonPriceIndex } from "@/lib/cityVenueIds";
import { londonDestination, readMeetingVenues, routeMeetings, walkFrom, type Routed } from "./meetingJourneys";
import MeetingPicks, { type MeetingCandidate } from "./MeetingPicks";

type Props = {
  stops: readonly PlanStopDTO[];
  needs: GroupPrefsOverlap["hardConstraints"] | null;
  retryPrefs: () => void;
};

type StopRead = { key: string; venues: Map<string, Venue | null> };
const AREAS: readonly NightArea[] = getNightAreasForCity("london");
const PRIVACY_NOTE =
  "Pick broad area names only. They stay on this device and are never shared with the plan.";
const BASIS_NOTE =
  "Straight-line walking estimates from each area's centre. The real walk may be longer, and we haven't checked for step-free access.";

function ChosenAreas({ areas, onRemove }: { areas: readonly NightArea[]; onRemove: (slug: string) => void }) {
  return (
    <div className="matchGroupPrefs__chips" role="group" aria-label="Chosen starting areas">
      {areas.map((area) => (
        <button
          key={area.slug}
          type="button"
          className="matchGroupPrefs__chip"
          aria-label={`Remove ${area.name}`}
          onClick={() => onRemove(area.slug)}
        >
          {area.name} ×
        </button>
      ))}
    </div>
  );
}

function JourneyComparison({ stops, origins, venues, needs, retryPrefs, retryVenues }: Props & {
  venues: StopRead["venues"]; origins: NightArea[]; retryVenues: () => void;
}) {
  const [answer, setAnswer] = useState<{ origins: NightArea[]; routes: Map<string, Routed> | null }>();
  const routes = answer?.origins === origins ? answer.routes : null;
  const checking = answer?.origins === origins && !answer.routes;
  const running = useRef<AbortController | null>(null);
  useEffect(() => {
    const cancel = () => {
      running.current?.abort();
      running.current = null;
    };
    const expire = () => { cancel(); setAnswer(undefined); };
    const onVisibility = () => { if (document.hidden) expire(); };
    window.addEventListener("pagehide", expire);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      cancel();
      window.removeEventListener("pagehide", expire);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [origins]);
  useEffect(() => {
    if (!routes) return;
    const timer = window.setTimeout(() => setAnswer(undefined), 3 * 60_000);
    return () => window.clearTimeout(timer);
  }, [routes]);

  async function checkRoutes() {
    if (running.current) return;
    const controller = new AbortController();
    running.current = controller;
    setAnswer({ origins, routes: null });
    const results = await routeMeetings(venues, origins, AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)]));
    if (controller.signal.aborted) return;
    setAnswer({ origins, routes: results });
    running.current = null;
  }

  const candidates: MeetingCandidate[] = [];
  const rows = stops.map(({ venueId: id, venueName: name, listedPint }) => {
    const venue = venues.get(id);
    if (!venue) return <li key={id}>{name}: journey time unknown</li>;
    if (!londonDestination(id, venue)) return <li key={id}>{name}: outside London coverage</li>;
    const route = routes?.get(id);
    const journeys = route?.minutes ?? origins.map((area) => walkFrom(area, venue));
    const average = Math.ceil(journeys.reduce((sum, value) => sum + value, 0) / journeys.length);
    if (venue.id === id) candidates.push({ id, name, venue, listedPint, journeys, source: route ? "route" : "walk-estimate" });
    const label = route ? "Route (" + [...new Set(route.modes)].join(", ") + ")"
      : routes ? "Walking estimate" : "";
    return <li key={id}>{name}: {label ? label + ", " : ""}longest {Math.max(...journeys)} min, average {average} min</li>;
  });
  return <>
    <ul aria-label="Journey comparison">{rows}</ul>
    {[...venues.values()].includes(null) && <button type="button" className="planCollab__quiet" onClick={retryVenues}>Retry missing pubs</button>}
    {candidates.length > 0 && <>
      <p className="matchGroupPrefs__intro">Check trips leaving now. The planner receives area centres and pub locations. Routes can include walking. Step-free entry describes the pub only.</p>
      <button type="button" className="planCollab__quiet" disabled={checking} onClick={() => void checkRoutes()}>
        {checking ? "Checking routes…" : routes ? "Check routes again" : "Check public transport"}
      </button>
      {routes && routes.size < candidates.length && <p role="status">Some routes are unavailable. Walking estimates are marked above.</p>}
      <MeetingPicks candidates={candidates} needs={needs} count={origins.length} retryPrefs={retryPrefs} />
    </>}
  </>;
}

export default function FairMeetingOrigins(props: Props) {
  const { user, accountRevision } = useAuth();
  return <Comparison key={`${user?.id}:${accountRevision}`} {...props} />;
}

function Comparison({ stops, needs, retryPrefs }: Props) {
  const [enabled, setEnabled] = useState(false);
  const [choice, setChoice] = useState("");
  const [areaSlugs, setAreaSlugs] = useState<string[]>([]);
  const origins = useMemo(() => AREAS.filter((area) => areaSlugs.includes(area.slug)), [areaSlugs]);
  const [read, setRead] = useState<StopRead | null>(null);
  const [attempt, setAttempt] = useState(0);
  const unique = [...new Map(stops.map((stop) => [stop.venueId, stop])).values()];
  const stopKey = unique.map((stop) => stop.venueId).join("\n");
  const supported = unique.every((stop) => usesLondonPriceIndex(stop.venueId));

  useEffect(() => {
    if (!enabled || !stopKey || !supported) return;
    const controller = new AbortController();
    void readMeetingVenues(stopKey.split("\n"), AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)])).then((venues) => {
      if (!controller.signal.aborted) setRead({ key: stopKey, venues });
    });
    return () => controller.abort();
  }, [enabled, stopKey, attempt, supported]);

  if (stops.length === 0) return null;
  if (!supported) return <p className="matchGroupPrefs__status">Journey comparison is available for London Plans only.</p>;
  const venues = read?.key === stopKey ? read.venues : null;

  function toggle() {
    // Either way, start from nothing: no area and no located pub carries over.
    setEnabled((current) => !current);
    setChoice("");
    setAreaSlugs([]);
    setRead(null);
  }

  function addArea() {
    if (!AREAS.some((area) => area.slug === choice) || areaSlugs.includes(choice)) return;
    setAreaSlugs((current) => [...current, choice]);
    setChoice("");
  }

  return (
    <div className="matchGroupPrefs__field">
      <strong>Meeting point</strong>
      <div className="matchGroupPrefs__actions">
        <button type="button" className="matchGroupPrefs__chip" aria-pressed={enabled} onClick={toggle}>
          Compare journeys from broad areas
        </button>
      </div>
      {enabled ? (
        <>
          <p className="matchGroupPrefs__intro">{PRIVACY_NOTE}</p>
          <div className="matchGroupPrefs__actions">
            <select aria-label="Broad starting area" value={choice} onChange={(event) => setChoice(event.target.value)}>
              <option value="">Choose an area</option>
              {AREAS.filter((area) => !areaSlugs.includes(area.slug)).map((area) => (
                <option key={area.slug} value={area.slug}>{area.name}</option>
              ))}
            </select>
            <button type="button" className="planCollab__quiet" onClick={addArea} disabled={!choice}>
              Add area
            </button>
          </div>
          {origins.length > 0 ? (
            <>
              <ChosenAreas areas={origins} onRemove={(slug) => setAreaSlugs((current) => current.filter((held) => held !== slug))} />
              <p className="matchGroupPrefs__status">{BASIS_NOTE}</p>
              {venues ? (
                <JourneyComparison key={stopKey} stops={unique} origins={origins}
                  venues={venues} needs={needs} retryPrefs={retryPrefs}
                  retryVenues={() => { setRead(null); setAttempt((n) => n + 1); }} />
              ) : (
                <p className="matchGroupPrefs__status" role="status">Finding the pubs on this plan.</p>
              )}
            </>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
