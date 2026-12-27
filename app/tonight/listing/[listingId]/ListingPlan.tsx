"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { PLAN_TITLE_MAX } from "@/lib/plan";
import { londonDateTimeInputFromIso } from "@/lib/planIntake";
import { eventPlanFinish } from "@/lib/planWhen";
import type { PublicVibesDate } from "@/lib/publicVibesDates.server";
import { startPlanDraft } from "@/lib/startPlanDraft";
import { useListingBoundaryClock } from "@/lib/useListingBoundaryClock";
import { meetingOptions, type NearbyPub } from "@/lib/vibesMeetings";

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

export default function ListingPlan({ event, pubs, renderedAt }: {
  event: PublicVibesDate; pubs: NearbyPub[]; renderedAt: number;
}) {
  const router = useRouter();
  const [early, setEarly] = useState(false);
  const [laterId, setLaterId] = useState<string>();
  const [delay, setDelay] = useState(0);
  const [notice, setNotice] = useState("");
  const now = useListingBoundaryClock([event], renderedAt);
  const { before, after } = meetingOptions(event, pubs, now, delay, early);
  const first = early && before;
  const last = after?.id === laterId ? after : null;
  if (Date.parse(event.startsAt) <= now) return <p>This event has started.</p>;

  function start() {
    if ((first ? first.at : Date.parse(event.startsAt)) <= Date.now()) {
      setNotice("That time has passed. Refresh the listing to check the times.");
      return;
    }
    const venue = { ...event.venue, eventEnd: eventPlanFinish(event.endsAt, last?.at) };
    const stops = [...(first ? [first] : []), venue, ...(last ? [last] : [])];
    const time = first ? first.time : londonDateTimeInputFromIso(event.startsAt)!;
    const schedule = (first ? ` · ${clock.format(new Date(event.startsAt))}` : "") + (last ? ` · Next ${clock.format(last.at)}` : "");
    const title = event.title.slice(0, PLAN_TITLE_MAX - schedule.length).trimEnd() + schedule;
    const result = startPlanDraft(stops, () => window.confirm("Replace the Plan you started? Cancel to keep it."), { startTime: time, title });
    if (result === "started" || result === "withheld") router.push("/plan");
    if (result === "unsaved") setNotice("This browser couldn’t keep the draft. Allow site storage and try again.");
  }

  return <section className="listingBlock listingMeet" aria-labelledby="listing-meet">
    <h2 id="listing-meet">Meet at {event.venue.name}</h2>
    {before && <MeetingChoice choice={before} label="Meet first" checked={early} select={setEarly} />}
    {after && <MeetingChoice choice={after} label="Afterwards" checked={Boolean(last)} select={value => setLaterId(value ? after.id : undefined)} />}
    {event.endsAt && pubs.length > 0 && (last || delay > 0 || !after) && <label>Extra time before you leave
      <select value={delay} onChange={e => setDelay(Number(e.target.value))}>
        {[0, 15, 30, 60].map(minutes => <option key={minutes} value={minutes}>{minutes} min</option>)}
      </select>
    </label>}
    {laterId && after && !last && <p role="status">The later pub has changed. Select it to add it to your Plan.</p>}
    {!after && <p className="listingMuted">{event.endsAt ? "We couldn’t find a later stop nearby." : "No finish time listed. Add a later pub when you know."}</p>}
    <Button onClick={start} type="button">Start a private Plan</Button>
    <p className="listingMuted">One invite for all stops. This won’t book a place or change your reply.</p>
    {notice && <p role="status">{notice}</p>}
  </section>;
}
