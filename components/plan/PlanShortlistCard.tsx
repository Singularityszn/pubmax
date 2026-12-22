"use client";

import type { ReactNode } from "react";
import { PintPriceBadge } from "@/components/PriceBadge";

import { shortlistOptionView, type ShortlistOption, type ShortlistView } from "@/lib/planShortlist";
import { londonMatchTime, type MatchFixture } from "@/lib/sport/matchDay";
import { venueDirectionsUrl } from "@/lib/venueJourney";
import PlanShortlistPrice from "./PlanShortlistPrice";

const londonMeetingTime = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London", weekday: "short", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit",
});

export function FixtureKickoff({ fixture, confirmed }: { fixture: MatchFixture; confirmed: boolean }) {
  return <div>
    <h2>{fixture.title}</h2>
    {!confirmed ? <p>Kick-off <time dateTime={fixture.kickoff}>{londonMatchTime.format(new Date(fixture.kickoff))}</time> London time</p> : null}
  </div>;
}

export function ShortlistOptionDetails({ option, price }: { option: ShortlistOption; price?: ReactNode }) {
  const current = shortlistOptionView(option);
  const reasons = price ? current.reasons.filter((reason) => !reason.includes("pint limit") && !reason.includes("pint to check")) : current.reasons;
  return <>
    {current.screening ? <p>{current.venueName} confirmed on <time dateTime={current.screening.confirmedAt}>
      {new Date(current.screening.confirmedAt).toLocaleDateString("en-GB", { timeZone: "Europe/London", dateStyle: "medium" })}
    </time></p> : null}
    {price ?? <ShortlistPrice option={current} />}
    {reasons.length ? <p>{reasons.join(" · ")}</p> : null}
  </>;
}

function ShortlistPrice({ option }: { option: ShortlistOption }) {
  const price = option.listedPint;
  if (!price) return <p>No current listed pint price</p>;
  return (
    <div>
      <PintPriceBadge priceGbp={price.priceGbp} venueId={option.venueId} place={option} /> {price.pintName || "Listed pint"}{price.pintName ? " · pint" : null}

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
      <p>{option.screening ? view.screeningScheduleChange ? "Planned kick-off " : "Kick-off " : ""}<time dateTime={confirmed.startTime}>{londonMeetingTime.format(new Date(confirmed.startTime))}</time> London time</p>
      {view.screeningScheduleChange ? <p role="status">
        {view.screeningScheduleChange.kickoff ? <>{view.screeningChanged ? "Time changed - check with the pub." : "Time changed - the pub re-confirmed."} New kick-off <time dateTime={view.screeningScheduleChange.kickoff}>
          {londonMeetingTime.format(new Date(view.screeningScheduleChange.kickoff))}
        </time> London time.</> : <>Kick-off unverified - check with the pub.</>}
      </p> : view.screeningChanged ? <p>The pub no longer has a confirmation for this kick-off. Check with the pub before you travel.</p> : null}
      <a href={venueDirectionsUrl(option, null, { mode: "walking" })} target="_blank" rel="noopener noreferrer">
        Open directions
      </a>
      {priceReporting ? <PlanShortlistPrice key={option.venueId} option={option} /> : null}
    </div>
  );
}
