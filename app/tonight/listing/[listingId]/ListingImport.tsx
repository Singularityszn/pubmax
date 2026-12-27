"use client";

import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import type { PublicVibesDate } from "@/lib/publicVibesDates.server";
import { matchListingImport } from "@/lib/vibesListingImport";
import { vibesListingHref } from "@/lib/vibesHref";
import "./listing.css";

const dateTime = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", dateStyle: "medium", timeStyle: "short" });

export default function ListingImport({ dates }: { dates: PublicVibesDate[] }) {
  const [matches, setMatches] = useState<PublicVibesDate[] | null>(null);
  return <section className="listingBlock listingMeet" aria-labelledby="listing-import">
    <h1 id="listing-import">Bring an event into a Plan</h1>
    {dates.length === 0 ? <p>There are no confirmed dates to match right now. <Link href="/plan" prefetch={false}>Plan a night yourself</Link></p> :
    <form className="listingMeet" onSubmit={e => {
      e.preventDefault();
      const input = e.currentTarget.querySelector("textarea")!;
      const matches = matchListingImport(input.value, dates).filter(date => Date.parse(date.startsAt) > Date.now());
      if (matches.length) input.value = "";
      setMatches(matches);
    }}>
      <label>Paste a public event link or one calendar entry
        <textarea className="ph-no-capture" required rows={3} autoComplete="off" spellCheck={false} maxLength={32_768} onChange={() => setMatches(null)} />
      </label>
      <Button type="submit" variant="secondary">Preview event</Button>
    </form>}
    <div aria-live="polite">
      {matches?.length === 0 && <p>No matching public date. Check the link and time. We didn’t open the link.</p>}
      {matches?.map(date => <div key={date.id} className="listingMeet">
        <b>{date.title} at {date.venue.name}</b>
        <span>{date.venue.address}</span>
        <span>{dateTime.format(new Date(date.startsAt))} · {date.endsAt ? `Ends ${dateTime.format(new Date(date.endsAt))}` : "Finish unknown"}</span>
        <Button asChild variant="secondary"><Link<string> prefetch={false} href={vibesListingHref({ listingId: date.id, startsAt: date.startsAt })!}>Use this date</Link></Button>
      </div>)}
    </div>
  </section>;
}
