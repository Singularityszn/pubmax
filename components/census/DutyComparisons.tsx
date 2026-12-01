import Link from "next/link";
import ShareBar from "@/components/share/ShareBar";
import type { DutyArea, DutyPubPair } from "@/lib/dutyComparison.server";
import { DUTY_CENSUS, DUTY_CENSUS_DAYS } from "@/lib/dutyCensus";
import { formatGbp } from "@/lib/formatGbp";
import { formatPintIndexDate } from "@/lib/pintIndex";
import { priceMovementLine } from "@/lib/priceMovementLine";

export function dutyCardKey(pair: DutyPubPair): string {
  return `${pair.before.id}.${pair.after.id}`;
}

export function dutyCardCopy(pair: DutyPubPair) {
  const { before, after } = pair;
  return {
    title: `${pair.drink} at ${pair.pub}`,
    description: `${pair.serving} · Pint Drops logged ${formatGbp(before.priceGbp)} on ${formatPintIndexDate(before.createdAt)} and ${formatGbp(after.priceGbp)} on ${formatPintIndexDate(after.createdAt)}. ${priceMovementLine(pair.deltaPence / 100, 0)}`,
    url: `/pint-index?duty=${encodeURIComponent(dutyCardKey(pair))}`,
  };
}

export function DutyCard({ pair }: { pair: DutyPubPair }) {
  const copy = dutyCardCopy(pair);
  return (
    <article className="dutyPair" aria-label={copy.title}>
      <h4>{copy.title}</h4>
      <p className="dutyPairMeasure">{pair.serving} · {priceMovementLine(pair.deltaPence / 100, 0)}</p>
      <dl className="dutyPairPrices">
        {(["before", "after"] as const).map((period) => {
          const price = pair[period];
          return (
            <div key={period}>
              <dt>{period === "before" ? "Before" : "After"}</dt>
              <dd>
                <strong>{formatGbp(price.priceGbp)}</strong>
                <Link prefetch={false} href={`/p/${encodeURIComponent(price.id)}`}>
                  Pint Drop · <time dateTime={price.createdAt}>{formatPintIndexDate(price.createdAt)}</time>
                </Link>
              </dd>
            </div>
          );
        })}
      </dl>
      <ShareBar url={copy.url} title={copy.title} text={copy.description} compact />
    </article>
  );
}

export default function DutyComparisons({ areas }: { areas: DutyArea[] }) {
  if (!areas.length) return null;
  return (
    <section id="duty-comparisons" className="pintIndexSection" aria-labelledby="duty-heading">
      <h2 id="duty-heading" className="listingSectionTitle">Prices either side of the duty change</h2>
      <p className="listingSectionDek">
        The last Pint Drop before {DUTY_CENSUS_DAYS.riseLong} and the first afterwards, for the same drink and serving at the same pub.
        {" "}<a className="listingLink" href={DUTY_CENSUS.source.url}>Duty change on GOV.UK</a>
      </p>
      {areas.map(({ name, pairs }) => {
        const higher = pairs.filter((pair) => pair.deltaPence > 0).length;
        const lower = pairs.filter((pair) => pair.deltaPence < 0).length;
        return (
          <section key={name} className="dutyArea">
            <h3>{name}</h3>
            <p className="listingSectionDek">{higher} higher · {lower} lower · {pairs.length - higher - lower} unchanged</p>
            <div className="dutyPairs">{pairs.map((pair) => <DutyCard key={dutyCardKey(pair)} pair={pair} />)}</div>
          </section>
        );
      })}
    </section>
  );
}
