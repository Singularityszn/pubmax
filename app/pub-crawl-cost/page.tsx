import { headers } from "next/headers";
import Link from "next/link";

import SiteNav from "@/components/nav/SiteNav";
import JsonLd from "@/components/seo/JsonLd";
import Kicker from "@/components/ui/kicker";
import { infoPageMetadata } from "@/lib/infoPageMetadata";
import { calculateCrawlCost, parsePriceToPence } from "@/lib/crawlCostCalculator";
import { formatPence } from "@/lib/formatGbp";
import { buildLeagueTable, formatPintIndexDate, indexSummary } from "@/lib/pintIndex";
import { pintIndexMeetsAdmissionFloor } from "@/lib/pintIndexArchive";
import { loadPublicPintIndexSnapshotOrThrow } from "@/lib/pintIndexSnapshot.server";
import CrawlCostCalculator, { type PriceSuggestion } from "./CrawlCostCalculator";

import "../legal.css";
import "./pub-crawl-cost.css";

// /pub-crawl-cost - a free tool with a permanent page (BACKLINK PLAYBOOK,
// tactics 38 to 43, docs/growth/BACKLINK_PLAYBOOK.md). Every sum is in
// lib/crawlCostCalculator.ts and tested there on normal and unusual inputs.

const SITE_URL = "https://pubmaxxing.com";
const PAGE_TITLE = "Pub crawl cost calculator";
const PAGE_DESCRIPTION =
  "Plan a London pub crawl budget. Enter the price of a drink and the number of stops to see your share, the group total and the cost of a round.";

export const metadata = infoPageMetadata("/pub-crawl-cost", PAGE_TITLE, PAGE_DESCRIPTION);

type BudgetReference = PriceSuggestion & { edition: string; pubCount: number };

async function priceSuggestion(): Promise<BudgetReference | null> {
  const snapshot = await loadPublicPintIndexSnapshotOrThrow();
  if (!pintIndexMeetsAdmissionFloor(snapshot)) return null;
  const { averageGbp, pubCount } = indexSummary(buildLeagueTable(snapshot));
  if (averageGbp === null) return null;
  return {
    price: averageGbp.toFixed(2),
    label: "Price per drink",
    edition: formatPintIndexDate(snapshot.generatedAt),
    pubCount,
  };
}

const JSON_LD = {
  "@context": "https://schema.org",
  "@type": "WebApplication",
  name: PAGE_TITLE,
  description: PAGE_DESCRIPTION,
  url: `${SITE_URL}/pub-crawl-cost`,
  applicationCategory: "UtilitiesApplication",
  operatingSystem: "Any",
  isAccessibleForFree: true,
  offers: { "@type": "Offer", price: "0", priceCurrency: "GBP" },
  creator: { "@type": "Organization", name: "PUBMAXX", url: SITE_URL },
};

function BudgetExample({ reference }: { reference: BudgetReference | null }) {
  if (!reference) return null;
  const input = { people: 4, stops: 4, drinksPerStop: 1, pricePence: parsePriceToPence(reference.price) };
  const cost = calculateCrawlCost(input);
  if (!cost.ok) return null;
  return (
    <p className="legalBody">
      One pint in each of {input.stops} pubs would cost <strong>{formatPence(cost.perPersonPence)} per person</strong>{" "}
      or {formatPence(cost.totalPence)} for {input.people} friends, before food or travel.
      This example uses the London average of {formatPence(input.pricePence)} across {reference.pubCount.toLocaleString("en-GB")} pubs
      in the <Link href="/pint-index" className="legalLink">{reference.edition} Pint Index</Link>.
    </p>
  );
}

export default async function PubCrawlCostPage() {
  const [suggestion, requestHeaders] = await Promise.all([priceSuggestion(), headers()]);
  const nonce = requestHeaders.get("x-nonce") ?? undefined;

  return (
    <>
    <JsonLd data={JSON_LD} nonce={nonce} />
    <SiteNav />
    <main id="main" className="legalPage">
      <header className="legalHead">
        <Kicker>Free tool</Kicker>
        <h1 className="legalTitle">Pub crawl cost calculator</h1>
        <p className="legalLede">
          Enter your group, your pubs and the price of a drink. See the cost for
          each person and the difference between taking turns and splitting the bill.
        </p>
      </header>

      <section className="legalSection" aria-labelledby="calculator">
        <h2 id="calculator" className="legalH2">Your crawl</h2>
        <CrawlCostCalculator suggestion={suggestion} />
      </section>

      <section className="legalSection" aria-labelledby="how">
        <h2 id="how" className="legalH2">How much should I budget for a London pub crawl?</h2>
        <BudgetExample reference={suggestion} />
        <p className="legalBody">
          A round buys one drink for everyone. Multiply the number of pubs by the drinks
          each person has at each stop. If those rounds don’t divide evenly between
          you, some people buy one more than others. Split the bill to pay the same amount each.
        </p>
        <p className="legalBody">
          The calculator uses your drink price and works in whole pence. Check{" "}
          <Link href="/map" prefetch={false} className="legalLink">listed prices on the map</Link>{" "}
          or <Link href="/borough" className="legalLink">compare London boroughs</Link>.
        </p>
      </section>

      <section className="legalSection" aria-labelledby="link">
        <h2 id="link" className="legalH2">Link to this calculator</h2>
        <p className="legalBody">
          This address will not change:{" "}
          <span className="crawlCostUrl">{SITE_URL}/pub-crawl-cost</span>. You can
          link to it from a guide or an article at no cost.
        </p>
      </section>
    </main>
    </>
  );
}
