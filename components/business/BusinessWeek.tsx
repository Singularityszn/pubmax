"use client";

import { useBusinessRead } from "@/components/business/useBusinessRead";
import { Button } from "@/components/ui/button";
import { RETURNING_GUESTS_MIN, type BusinessFigureKey, type BusinessSummary } from "@/lib/businessSummary";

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

export default function BusinessWeek({ venueId }: { venueId: string }) {
  const { data, failed, refresh } = useBusinessRead<{ summary: BusinessSummary }>(
    `/api/business/summary?venueId=${encodeURIComponent(venueId)}`, REFRESH_MS);
  return (
    <section className="businessWeek" aria-labelledby="business-week">
      <h2 id="business-week">Last 7 days</h2>
      {data ? <Week summary={data.summary} retry={failed ? undefined : refresh} /> : failed ? null : <p role="status">Loading your figures…</p>}
      {failed ? (
        <div className="businessRetry" role="status">
          <p>{data ? "These figures may be out of date." : "We could not load your figures just now."}</p>
          <Button shape="pill" type="button" variant="secondary" onClick={refresh}>Try again</Button>
        </div>
      ) : null}
    </section>
  );
}

function Week({ summary, retry }: { summary: BusinessSummary; retry?: () => void }) {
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
      <div>
        <h3>Guests who came back</h3>
        {summary.returning === "unavailable" ? (
          <div className="businessRetry" role="status">
            <p>We could not load returning guests just now.</p>
            {retry && <Button shape="pill" type="button" variant="secondary" onClick={retry}>Try again</Button>}
          </div>
        ) : <p>{summary.returning == null
          ? `We show a count when at least ${RETURNING_GUESTS_MIN} guests visited in both of the last two full weeks, Monday to Sunday.`
          : `${summary.returning.toLocaleString("en-GB")} guests visited in both of the last two full weeks, Monday to Sunday. Each guest counts once.`}</p>}
        <a className="businessLink" href="#business-offers">Rewards for regulars</a>
      </div>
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
