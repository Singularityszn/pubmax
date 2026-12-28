import { useEffect, useRef, useState } from "react";
import MeetingPicks, { type MeetingCandidate } from "@/components/plan/MeetingPicks";
import { loadPlanVenueOptions } from "@/components/plan/loadPlanVenueOptions";
import { readMeetingVenues, walkFrom } from "@/components/plan/meetingJourneys";
import { Button } from "@/components/ui/button";
import ReadUnavailable from "@/components/ui/read-unavailable";
import { getCity } from "@/lib/cities";
import { overlapGroupPrefs } from "@/lib/groupPrefs";
import { haversineKm } from "@/lib/haversine";
import { nightAreasByCity, tryGetNightArea, type NightArea } from "@/lib/nightAreas";
import { offeredPlanPubs } from "@/lib/planVenueOptions";

const areas = nightAreasByCity();
const pageSize = 6;

async function nearby(area: NightArea, signal: AbortSignal) {
  const { venues } = await loadPlanVenueOptions(area.cityId, "", true, signal);
  return offeredPlanPubs(venues).flatMap(({ lat, lng, id, name, listedPint }) => {
    if (lat == null || lng == null) return [];
    const km = haversineKm([area.centre.lng, area.centre.lat], [lng, lat]);
    return km <= area.radiusKm ? [{ id, name, km, listedPint }] : [];
  }).sort((a, b) => a.km - b.km);
}

type AreaRead = { pubs: Awaited<ReturnType<typeof nearby>>; rows: MeetingCandidate[]; checked: number };

function LocalPicks({ area }: { area: NightArea }) {
  const [needs, setNeeds] = useState(overlapGroupPrefs([]).hardConstraints);
  const [limit, setLimit] = useState(pageSize);
  const [attempt, setAttempt] = useState(0);
  const [read, setRead] = useState<AreaRead | null>();
  const previous = useRef<AreaRead | undefined>(undefined);
  const retry = () => { previous.current = undefined; setRead(undefined); setAttempt((value) => value + 1); };
  useEffect(() => {
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)]);
    const held = previous.current;
    async function check() {
      const pubs = held?.pubs ?? await nearby(area, signal);
      const rows = [...(held?.rows ?? [])];
      let checked = held?.checked ?? 0;
      while (checked < Math.min(pubs.length, limit) && !signal.aborted) {
        const page = pubs.slice(checked, checked + pageSize);
        const venues = await readMeetingVenues(page.map((pub) => pub.id), signal);
        for (const { id, name, listedPint } of page) {
          const venue = venues.get(id);
          if (venue) rows.push({ id, name, venue, listedPint, journeys: [walkFrom(area, venue)], source: "walk-estimate" });
        }
        checked += page.length;
      }
      if (controller.signal.aborted) return;
      previous.current = { pubs, rows, checked: Math.min(limit, pubs.length) };
      setRead(previous.current);
    }
    void check().catch(() => { if (!controller.signal.aborted) setRead(null); });
    return () => controller.abort();
  }, [area, limit, attempt]);
  const partial = read && read.rows.length < read.checked;
  const loading = read && read.checked < limit && read.pubs.length > read.checked;
  return <>
    <div className="myPlacesLinks">
      <label><input type="checkbox" checked={needs.accessibilityRequired}
        onChange={(e) => setNeeds({ ...needs, accessibilityRequired: e.target.checked })} /> Step-free entry</label>
      <label><input type="checkbox" checked={needs.budgetBand === "under6"}
        onChange={(e) => setNeeds({ ...needs, budgetBand: e.target.checked ? "under6" : null })} /> Under £6 a pint</label>
      <label><input type="checkbox" checked={needs.zeroProofRequired}
        onChange={(e) => setNeeds({ ...needs, zeroProofRequired: e.target.checked })} /> Alcohol-free options</label>
    </div>
    {read === undefined ? <p role="status">Checking pubs in {area.name}.</p> : !read ?
      <ReadUnavailable subject="nearby pubs" onRetry={retry} /> : <>
      {partial && <ReadUnavailable subject="some nearby pubs" onRetry={retry} />}
      {read.rows.length > 0 ? <MeetingPicks nearby candidates={read.rows} needs={needs} count={1} retryPrefs={retry} />
        : !partial && <p>No pubs found in this area. Try another area.</p>}
      {read.pubs.length > read.checked && <Button variant="secondary" size="sm" disabled={!!loading}
        onClick={() => setLimit(limit + pageSize)}>{loading ? "Checking pubs…" : "Check more pubs"}</Button>}
    </>}
  </>;
}

export default function NearbyPubs() {
  const [slug, setSlug] = useState("");
  const area = tryGetNightArea(slug);
  return <>
    <select aria-label="Where to meet" value={slug} onChange={(event) => setSlug(event.target.value)}>
      <option value="">Choose an area</option>
      {areas.map((group) => <optgroup key={group.cityId} label={getCity(group.cityId).displayName}>
        {group.areas.map((item) => <option key={item.slug} value={item.slug}>{item.name}</option>)}
      </optgroup>)}
    </select>
    {area && <LocalPicks key={slug} area={area} />}
  </>;
}
