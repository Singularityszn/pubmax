"use client";

import type { Route } from "next";
import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import type { PublicVibesDate } from "@/lib/publicVibesDates.server";
import { matchListingImport } from "@/lib/vibesListingImport";
import { vibesListingHref } from "@/lib/vibesHref";
import "./listing.css";

const dateTime = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", dateStyle: "medium", timeStyle: "short" });

export default function ListingImport({ dates, planHref }: { dates: PublicVibesDate[]; planHref: Route }) {
  const [matches, setMatches] = useState<PublicVibesDate[] | null>(null);
  return <section className="listingBlock listingMeet" aria-labelledby="listing-import">
    <h1 id="listing-import">Add an event link</h1>
    {dates.length === 0 ? <p>No events to match right now. <Link<string> href={planHref} prefetch={false}>Plan a night</Link></p> :
    <form className="listingMeet" onSubmit={e => {
      e.preventDefault();
      const input = e.currentTarget.querySelector("textarea")!;
      const matches = matchListingImport(input.value, dates).filter(date => Date.parse(date.startsAt) > Date.now());
      if (matches.length) input.value = "";
      setMatches(matches);
    }}>
      <label>Paste an event link or calendar entry
        <textarea className="ph-no-capture" required rows={3} autoComplete="off" spellCheck={false} maxLength={32_768} onChange={() => setMatches(null)} />
      </label>
      <Button type="submit" variant="secondary">Find event</Button>
    </form>}
    <div aria-live="polite">
      {matches?.length === 0 && <p>No matching event. Check the link. We didn’t open it.</p>}
      {matches?.map(date => <div key={date.id} className="listingMeet">
        <b>{date.title} at {date.venue.name}</b>
        <span>{date.venue.address}</span>
        <span>{dateTime.format(new Date(date.startsAt))} · {date.endsAt ? `Ends ${dateTime.format(new Date(date.endsAt))}` : "Finish unknown"}</span>
        <Button asChild variant="secondary"><Link<string> prefetch={false} href={vibesListingHref({ listingId: date.id, startsAt: date.startsAt })!}>Use this event</Link></Button>
      </div>)}
    </div>
  </section>;
}
