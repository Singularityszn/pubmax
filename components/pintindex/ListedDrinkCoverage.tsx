import Link from "next/link";
import type { ListedDrinkCoverage as Coverage } from "@/lib/listedDrinkCoverage";
import { drinkLaneLabel } from "@/lib/drinkLanes";
import { pricedPubCountFromCoverage, pricedPubsSentence } from "@/lib/pricedPubCount";
import type { DrinkCategory } from "@/lib/drinks";

const CATEGORIES: readonly DrinkCategory[] = ["beer", "coffee", "alcohol-free", "wine", "cocktail", "soft-drink"];

export default function ListedDrinkCoverage({ coverage, status }: {
  coverage: Coverage;
  status: "ready" | "partial" | "degraded";
}) {
  return <section className="pintIndexSection" aria-labelledby="drinkCoverageHeading">
    <h2 id="drinkCoverageHeading" className="listingSectionTitle">How much of our pub list has a price?</h2>
    {status === "degraded" ? <p className="listingSectionDek">We could not read the pub list just now. Coverage is unavailable.</p> : <>
      <p className="listingSectionDek"><strong>{pricedPubsSentence(pricedPubCountFromCoverage(coverage), { percent: status === "ready" })}</strong></p>
      <p className="listingSectionDek">Each pub counts once per drink. The borough league also includes pubs outside this list and prices from earlier listings.</p>
      {status === "partial" ? <p role="status" className="listingSectionDek">The drink counts below are incomplete.</p> : null}
      <dl className="pintIndexStats">
        {CATEGORIES.map((category) => <div className="pintIndexStat" key={category}>
          <dt>{drinkLaneLabel(category)}</dt>
          <dd>{coverage.counts[category].toLocaleString("en-GB")}<small>of {coverage.total.toLocaleString("en-GB")} pubs</small></dd>
        </div>)}
      </dl>
      <Link href="/map?drink=coffee" prefetch={false} className="listingLink">See coffee on the map</Link>
    </>}
  </section>;
}
