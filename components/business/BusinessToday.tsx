"use client";

import GuestCode from "@/components/business/GuestCode";
import PubNights from "@/components/business/PubNights";
import PubOffers from "@/components/business/PubOffers";
import PubPrices from "@/components/business/PubPrices";
import { useBusinessRead } from "@/components/business/useBusinessRead";
import TableRequests from "@/components/business/TableRequests";
import { Button } from "@/components/ui/button";
import type { BusinessPub } from "@/lib/businessPubs";
import type { BusinessFigureKey, BusinessSummary } from "@/lib/businessSummary";
import type { PubGuestRewards } from "@/lib/pubRewards";

const REFRESH_MS = 60_000;

const FIGURE_LABELS: Record<BusinessFigureKey, string> = {
  came: "Guests who came",
  visits: "Visits you confirmed",
  opened: "Looked at your pub",
  directions: "Asked for directions",
  wanted: "Want to visit",
  planned: "New plans with you",
  menu: "Opened your menu",
  booking: "Went to book",
  shared: "Shared your pub",
};
/** What the pub itself confirmed leads, once there is any. */
const CONFIRMED: readonly BusinessFigureKey[] = ["came", "visits"];
const ALWAYS_SHOWN: readonly BusinessFigureKey[] = ["opened", "directions", "wanted", "planned"];

const shortDay = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const dayName = (day: string) => shortDay.format(new Date(day));

function change(total: number, previous: number | null): string | null {
  if (previous === null || (previous === 0 && total === 0)) return null;
  if (total === previous) return "Same as last week";
  return `${Math.abs(total - previous).toLocaleString("en-GB")} ${total > previous ? "more" : "fewer"} than last week`;
}

export default function BusinessToday({ pub, pubs, scanned, onChoose }: {
  pub: BusinessPub;
  /** A code a phone camera opened this page with, or nothing. */
  scanned: string;
  pubs: readonly BusinessPub[];
  onChoose: (venueId: string) => void;
}) {
  const { data, failed, refresh } = useBusinessRead<{ summary: BusinessSummary }>(
    `/api/business/summary?venueId=${encodeURIComponent(pub.venueId)}`, REFRESH_MS);
  const offers = useBusinessRead<PubGuestRewards>(`/api/pub-rewards?venueId=${encodeURIComponent(pub.venueId)}`, null);
  return (
    <div className="businessToday">
      <header className="businessHead">
        <h1>{pub.name}</h1>
        {pubs.length > 1 ? (
          <label>
            <span className="sr-only">Choose a pub</span>
            <select value={pub.venueId} onChange={(event) => onChoose(event.target.value)}>
              {pubs.map((row) => <option key={row.venueId} value={row.venueId}>{row.name}, {row.area}</option>)}
            </select>
          </label>
        ) : null}
      </header>
      {scanned || offers.data?.rewards.length ? <GuestCode scanned={scanned} /> : null}
      <div className="businessGuests">
        <TableRequests pub={pub} />
        <PubNights venueId={pub.venueId} />
        {offers.data ? <PubOffers venueId={pub.venueId} rewards={offers.data.rewards} onChange={offers.refresh} /> : null}
        <PubPrices venueId={pub.venueId} />
      </div>
      <section className="businessWeek" aria-labelledby="business-week">
        <h2 id="business-week">Last 7 days</h2>
        {data ? <Week summary={data.summary} /> : failed ? null : <p role="status">Loading your figures…</p>}
        {failed ? (
          <div className="businessRetry" role="status">
            <p>{data ? "These figures may be out of date." : "We could not load your figures just now."}</p>
            <Button shape="pill" type="button" variant="secondary" size="sm" onClick={refresh}>Try again</Button>
          </div>
        ) : null}
      </section>
    </div>
  );
}

function Week({ summary }: { summary: BusinessSummary }) {
  const figures = summary.figures.filter((figure) => CONFIRMED.includes(figure.key) && figure.total > 0)
    .concat(ALWAYS_SHOWN.map((key) => summary.figures.find((figure) => figure.key === key)!))
    .concat(summary.figures.filter((figure) => !CONFIRMED.includes(figure.key) && !ALWAYS_SHOWN.includes(figure.key) && figure.total > 0));
  return (
    <>
      <dl className="businessFigures">
        {figures.map(({ key, total, previous }) => {
          const line = change(total, previous);
          return (
            <div key={key}>
              <dt>{FIGURE_LABELS[key]}</dt>
              <dd className="businessFigure">{total.toLocaleString("en-GB")}</dd>
              {line ? <dd className="businessChange">{line}</dd> : null}
            </div>
          );
        })}
      </dl>
      <OpensChart opens={summary.opens} since={summary.since} />
    </>
  );
}

function OpensChart({ opens, since }: Pick<BusinessSummary, "opens" | "since">) {
  const peak = Math.max(0, ...opens.map(({ total }) => total ?? 0));
  if (since === null || peak === 0) return null;
  const first = opens[0]!.day;
  const last = opens[opens.length - 1]!.day;
  return (
    <figure className="businessChart">
      <figcaption>Looks each day{since > first ? `, counted since ${dayName(since)}` : ""}</figcaption>
      <ol>
        {opens.map(({ day, total }) => {
          const words = total === null ? `${dayName(day)}: not counted yet` : `${dayName(day)}: ${total.toLocaleString("en-GB")}`;
          return (
            <li key={day} tabIndex={0} aria-label={words} data-words={words}>
              <span style={{ height: `${((total ?? 0) / peak) * 100}%` }} />
            </li>
          );
        })}
      </ol>
      <div className="businessAxis" aria-hidden="true"><span>{dayName(first)}</span><span>{dayName(last)}</span></div>
    </figure>
  );
}
