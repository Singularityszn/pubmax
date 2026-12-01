"use client";

import { PintPriceBadge } from "@/components/PriceBadge";
import ListedPriceSource from "@/components/venue/ListedPriceSource";
import { shortlistOptionView, type ShortlistOption, type ShortlistView } from "@/lib/planShortlist";
import { useLiveClock } from "@/lib/useLiveClock";
import { venueDirectionsUrl } from "@/lib/venueJourney";
import PlanShortlistPrice from "./PlanShortlistPrice";

const londonMeetingTime = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London", weekday: "short", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit",
});

export function ShortlistOptionDetails({ option }: { option: ShortlistOption }) {
  const now = useLiveClock(60_000);
  const current = shortlistOptionView(option, now?.getTime());
  return <><ShortlistPrice option={current} /><p>{current.reasons.join(" · ")}</p></>;
}

function ShortlistPrice({ option }: { option: ShortlistOption }) {
  const price = option.listedPint;
  if (!price) return <p>No current listed pint price</p>;
  return (
    <div>
      <PintPriceBadge priceGbp={price.priceGbp} venueId={option.venueId} /> {price.pintName}
      <ListedPriceSource evidence={price} />
    </div>
  );
}

export function ConfirmedShortlist({ view, priceReporting = false }: { view: ShortlistView; priceReporting?: boolean }) {
  const confirmed = view.confirmed;
  const option = view.options.find((entry) => entry.venueId === confirmed?.venueId);
  if (!confirmed || !option) return null;
  return (
    <div className="planShortlist__option">
      <h2>{option.venueName}</h2>
      <p><time dateTime={confirmed.startTime}>{londonMeetingTime.format(new Date(confirmed.startTime))}</time> London time</p>
      <a href={venueDirectionsUrl(option, null, { mode: "walking" })} target="_blank" rel="noopener noreferrer">
        Open directions
      </a>
      {priceReporting ? <PlanShortlistPrice key={option.venueId} option={option} /> : null}
    </div>
  );
}
