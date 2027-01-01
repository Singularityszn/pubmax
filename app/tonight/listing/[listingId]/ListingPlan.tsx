"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { londonDateTimeInputFromIso } from "@/lib/planIntake";
import { getNightArea, type NightAreaSlug } from "@/lib/nightAreas";
import type { PublicVibesDate } from "@/lib/publicVibesDates.server";
import { startPlanDraft } from "@/lib/startPlanDraft";
import { useListingBoundaryClock } from "@/lib/useListingBoundaryClock";
import { meetingDeadlines, meetingOptions, type NearbyPub } from "@/lib/vibesMeetings";

const clock = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", weekday: "short", hour: "2-digit", minute: "2-digit" });

type Meeting = NonNullable<ReturnType<typeof meetingOptions>["before"]>;

function MeetingChoice({ choice, label, checked, select }: {
  choice: Meeting; label: string; checked: boolean; select: (selected: boolean) => void;
}) {
  return <label className="listingChoice">
    <input type="checkbox" checked={checked} onChange={e => select(e.target.checked)} />
    <span>{label} at {choice.name} · {clock.format(choice.at)}
      <small className="listingMuted">About {choice.walkMinutes} min walk{choice.unknown ? " · Check the opening hours" : ""}</small>
    </span>
  </label>;
}

export default function ListingPlan({ event, pubs, renderedAt, area, showBookingNote = true }: {
  showBookingNote?: boolean;
  event: Omit<PublicVibesDate, "url" | "sourceUrl">; pubs: NearbyPub[]; renderedAt: number; area: NightAreaSlug | null;
}) {
  const router = useRouter();
  const [earlyId, setEarlyId] = useState<string>();
  const [laterId, setLaterId] = useState<string>();
  const [delay, setDelay] = useState(0);
  const [notice, setNotice] = useState("");
  const now = useListingBoundaryClock([event, ...meetingDeadlines(event.startsAt, pubs)], renderedAt);
  const { before, after } = meetingOptions(event, pubs, now, delay, Boolean(earlyId));
  const first = before?.id === earlyId ? before : null;
  const last = after?.id === laterId ? after : null;
  if (Date.parse(event.startsAt) <= now) return <p>This event has started.</p>;

  function start() {
    if ((first ? first.at : Date.parse(event.startsAt)) <= Date.now()) {
      setNotice("That time has passed. Refresh to check the times.");
      return;
    }
    const stops = [...(first ? [first] : []), event.venue, ...(last ? [last] : [])];
    const time = first ? first.time : londonDateTimeInputFromIso(event.startsAt)!;
    const start = Date.parse(event.startsAt);
    const eventSchedule = {
      meet: first ? first.at : start, start,
      finish: event.endsAt ? Date.parse(event.endsAt) + (last ? delay * 60_000 : 0) : null,
      walk: last?.walkMinutes ?? null,
      venues: stops.map(stop => stop.id),
    };
    const result = startPlanDraft(stops, () => window.confirm("Replace the plan you started? Cancel to keep it."),
      { cityId: "london", startTime: time, title: event.title, eventSchedule, area });
    if (result === "started" || result === "withheld") router.push("/plan");
    if (result === "unsaved") setNotice("Couldn’t save the plan. Allow site storage in your browser, then try again.");
  }

  return <section className="listingBlock listingMeet" aria-labelledby="listing-meet">
    <h2 id="listing-meet">Meet at {event.venue.name}{area ? ` · ${getNightArea(area).name}` : ""}</h2>
    {before && <MeetingChoice choice={before} label="Meet first" checked={Boolean(first)} select={value => setEarlyId(value ? before.id : undefined)} />}
    {earlyId && !first && <p role="status">Your first meet-up time has passed. That pub won’t be added.</p>}
    {after && <MeetingChoice choice={after} label="Afterwards" checked={Boolean(last)} select={value => setLaterId(value ? after.id : undefined)} />}
    {event.endsAt && pubs.length > 0 && (last || delay > 0 || !after) && <label>Leave how long after it ends?
      <select value={delay} onChange={e => setDelay(Number(e.target.value))}>
        {[0, 15, 30, 60].map(minutes => <option key={minutes} value={minutes}>{minutes} min</option>)}
      </select>
    </label>}
    {laterId && !last && <p role="status">The later pub changed. It won’t be added unless you select it again.</p>}
    {!after && <p className="listingMuted">{event.endsAt ? "No pubs nearby for after." : "No finish time listed."}</p>}
    <Button onClick={start} type="button">Plan this</Button>
    {showBookingNote && <p className="listingMuted">This doesn’t book a place.</p>}
    {notice && <p role="status">{notice}</p>}
  </section>;
}
