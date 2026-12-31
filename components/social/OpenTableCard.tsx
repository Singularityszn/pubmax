import Link from "next/link";

import Kicker from "@/components/ui/kicker";
import type { FeaturedOpenTable } from "@/lib/featuredOpenTable.server";
import { displayHandle } from "@/lib/handleDisplay";
import { londonClockLabel } from "@/lib/londonHour";

import "./openTableCard.css";

const LONDON_DAY = new Intl.DateTimeFormat("en-GB", {
  weekday: "long",
  day: "numeric",
  month: "long",
  timeZone: "Europe/London",
});

/**
 * One selected upcoming night. The link opens the crew page, which owns
 * sign-in and the request to join. This card never joins.
 */
export default function OpenTableCard({ table }: { table: FeaturedOpenTable }) {
  const start = new Date(table.startsAt);
  return (
    <section className="socialOpenTable" aria-labelledby="social-open-table">
      <Kicker>Open crawl</Kicker>
      <h2 id="social-open-table">{table.meetingPubName}</h2>
      <p>
        <time dateTime={table.startsAt}>{`${LONDON_DAY.format(start)} · ${londonClockLabel(start)}`}</time>
        {" · London"}
      </p>
      <p>Hosted by {displayHandle(table.hostHandle)}</p>
      {table.placesLine === null ? null : <p>{table.placesLine}</p>}
      {table.price ? (
        <p className="socialAlternativeSource">
          {table.price.sentence}{" "}

        </p>
      ) : null}
      <Link className="socialOpenTableAction" prefetch={false} href={`/social/crews/${table.crewId}`}>
        View crawl
      </Link>
      <p className="socialAlternativeMeta openTableSmallPrint">Everyone buys their own. You don&rsquo;t have to drink alcohol.</p>
    </section>
  );
}
