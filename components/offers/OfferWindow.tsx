"use client";

import { useLiveClock } from "@/lib/useLiveClock";
import { useListingBoundaryClock } from "@/lib/useListingBoundaryClock";
import { publishedOffers } from "@/lib/publishedOffers";
import { offerDate, offerDays, offerDayName, offerSlots, type OfferSlot } from "@/lib/operatorOffers";
import { Button } from "@/components/ui/button";
import "./offers.css";

// Align to the wall clock so a deal ends at the stated minute even if opened mid-minute.
export function useOfferMinute(base: number) {
  const endsAt = new Date(base - base % 60_000 + 60_000).toISOString();
  return useListingBoundaryClock(base ? [{ endsAt }] : [], base);
}

async function save(slot: OfferSlot) {
  const [{ buildCrawlIcs, icsFilename }, { downloadIcs }] = await Promise.all([
    import("@/lib/icsExport"), import("@/lib/routePanelIcs"),
  ]);
  const { name, address, venueId } = slot.pub;
  const event = {
    id: venueId, title: name + " · " + slot.title,
    blurb: slot.terms + "\n" + slot.source, stops: [{ name, address }],
  };
  downloadIcs(icsFilename(event), buildCrawlIcs(event, {
    start: new Date(slot.startsAt), durationMinutes: (slot.endsAt - slot.startsAt) / 60_000,
  }));
}

export function OfferWindow({ slot, now }: { slot: OfferSlot; now: number }) {
  const live = slot.startsAt <= now && now < slot.endsAt;
  return <>
    <p className="pubOfferTime">
      {live ? <strong>On now</strong> : offerDayName(slot.date, now)}
      {" · "}{slot.start}–{slot.end}{slot.end < slot.start ? " next day" : ""}
    </p>
    <strong className="pubOfferTitle">{slot.title}</strong>
    <p className="pubOfferTerms">{slot.terms}</p>
    <div className="pubOfferActions">
      <Button type="button" variant="secondary" onClick={() => void save(slot)}>Add to calendar</Button>
      <a href={slot.source} target="_blank" rel="noopener noreferrer">Check offer</a>
    </div>
  </>;
}

export function PubHappyHour({ venueId }: { venueId: string }) {
  const pub = publishedOffers.find((offer) => offer.venueId === venueId);
  const time = useLiveClock(60_000, Boolean(pub));
  const now = useOfferMinute(time?.getTime() ?? 0);
  if (!pub || !time) return null;
  const dates = [offerDate(now, -1), ...offerDays(now)];
  const slots = dates.flatMap((date) => offerSlots(pub, date, now));
  if (!slots.length) return null;
  return <section className="pubOfferBlock" aria-label="Happy hours">
    <h3>Happy hours</h3>
    <p className="pubOfferNote">UK time · Check holiday hours before you go.</p>
    <OfferWindow slot={slots[0]!} now={now} />
    {slots.length > 1 ? <details>
      <summary>More times over the next 7 days</summary>
      {slots.slice(1).map((slot) => <div className="pubOfferBlock" key={slot.startsAt}>
        <OfferWindow slot={slot} now={now} />
      </div>)}
    </details> : null}
  </section>;
}
