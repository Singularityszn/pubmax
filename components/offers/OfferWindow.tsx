"use client";

import { useSearchParams } from "next/navigation";
import { reviewedBaseClub } from "@/lib/ukBaseClubs";
import { useLiveClock } from "@/lib/useLiveClock";
import { useListingBoundaryClock } from "@/lib/useListingBoundaryClock";
import { weeklyDeals, dayDealChosen, offerDate, offerDays, offerDayName, offerEndKey, offerSlotKey, offerSlots, offerTimeLabel, type OfferSlot, type PubOffer } from "@/lib/operatorOffers";
import { trackOffer } from "@/lib/offerAnalytics";
import type { UntimedBranchOffers } from "@/lib/branchSpecialOffers";
import { Button } from "@/components/ui/button";
import { UntimedBranchDeals } from "./UntimedBranchDeals";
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
    id: venueId + "-" + offerEndKey(slot), title: name + " · " + slot.title,
    blurb: slot.terms + "\n" + slot.source, stops: [{ name, address }],
  };
  downloadIcs(icsFilename(event), buildCrawlIcs(event, {
    start: new Date(slot.startsAt), durationMinutes: (slot.endsAt - slot.startsAt) / 60_000,
  }));
}

export function OfferTime({ slot, now }: {
  slot: Pick<OfferSlot, "date" | "start" | "end" | "startsAt" | "endsAt">; now: number;
}) {
  const live = slot.startsAt <= now && now < slot.endsAt;
  return <p className="pubOfferTime">
    {live ? <><strong>On now</strong>{" · "}</> : null}
    {offerTimeLabel(slot, now)}
  </p>;
}

export function OfferWindow({ slot, now, inFinder }: { inFinder?: boolean; slot: OfferSlot; now: number }) {
  return <>
    <OfferTime slot={slot} now={now} />
    <strong className="pubOfferTitle">{slot.title}</strong>
    <p className="pubOfferTerms">{slot.terms}</p>
    <div className="pubOfferActions">
      <Button type="button" variant="secondary" onClick={() => { if (inFinder) trackOffer("timed", "calendar"); void save(slot); }}>Add to calendar</Button>
      <a onClick={() => { if (inFinder) trackOffer("timed", "source"); }} href={slot.source} target="_blank" rel="noopener noreferrer">Check offer</a>
    </div>
  </>;
}

export function DayDeal({ deal, now, inFinder }: { inFinder?: boolean; deal: ReturnType<typeof weeklyDeals>[number]; now: number }) {
  return <>
    <p className="pubOfferTime">{offerDayName(deal.date, now)} · Check times with {reviewedBaseClub(deal.pub.venueId)?.name ?? "the venue"}</p>
    <strong className="pubOfferTitle">{deal.title}</strong>
    <p className="pubOfferTerms">{deal.terms}</p>
    <div className="pubOfferActions">
      <a onClick={() => { if (inFinder) trackOffer("weekly", "source"); }} href={deal.source} target="_blank" rel="noopener noreferrer">Check offer</a>
    </div>
  </>;
}

// The caller looks this pub up. This file carries no offer dataset to the browser.
export function PubOffers({ pub, branch }: { pub?: PubOffer; branch?: UntimedBranchOffers }) {
  return <>
    {pub && <PubSchedule pub={pub} />}
    {branch && <UntimedBranchDeals branch={branch} />}
  </>;
}

function PubSchedule({ pub }: { pub: PubOffer }) {
  const params = useSearchParams();
  const chosen = params?.get("sel") === pub.venueId ? params.get("offer") : null;
  const time = useLiveClock(60_000);
  const now = useOfferMinute(time?.getTime() ?? 0);
  if (!time) return null;
  const dates = [offerDate(now, -1), ...offerDays(now)];
  const slots = dates.flatMap((date) => offerSlots(pub, date, now));
  const selected = slots.find((slot) => offerSlotKey(slot) === chosen || String(slot.startsAt) === chosen);
  const first = selected ?? slots[0];
  const weekly = weeklyDeals(pub, dates, now, chosen);
  const selectedDay = weekly.filter((deal) => dayDealChosen(deal, chosen));
  const showDeal = (deal: (typeof weekly)[number]) => <div key={deal.title} className="pubOfferDay">
    <DayDeal deal={deal} now={now} />
  </div>;
  if (!first && !chosen && !weekly.length) return null;
  return <section className="pubOfferBlock" aria-label="Drink deals">
    <h3>Drink deals</h3>
    {chosen && !selected && !selectedDay.length ? <p className="pubOfferNote">That time is no longer listed.</p> : null}
    {selectedDay.map(showDeal)}
    {first ? <>
      <p className="pubOfferNote">UK time · Check holiday hours before you go.</p>
      <OfferWindow slot={first} now={now} />
    </> : null}
    {slots.length > 1 ? <details>
      <summary>More times over the next 7 days</summary>
      {slots.filter((slot) => slot !== first).map((slot) => <div className="pubOfferBlock" key={offerSlotKey(slot)}>
        <OfferWindow slot={slot} now={now} />
      </div>)}
    </details> : null}
    {weekly.filter((deal) => !selectedDay.includes(deal)).map(showDeal)}
  </section>;
}
