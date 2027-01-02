import type { Metadata } from "next";
import Link from "next/link";
import PendingLink from "@/components/nav/PendingLink";

import PricedLandingRows from "@/components/drinks/PricedLandingRows";
import GuidePubClicks from "@/components/guides/GuidePubClicks";
import SiteNav from "@/components/nav/SiteNav";
import CheapestAnswerText from "@/components/seo/CheapestAnswerText";
import JsonLd from "@/components/seo/JsonLd";
import Screen from "@/components/ui/screen";
import { cheapestAnswer, checkedTitle } from "@/lib/answerFirst";
import { formatPence } from "@/lib/formatGbp";
import { GUINNESS_ZERO_ROUTE, SIZE_NOT_STATED, type GuinnessZeroLanding, type GuinnessZeroPrice } from "@/lib/guinnessZero";
import { pricedLandingCountLabel, pricedLandingJsonLd } from "@/lib/pricedLanding";

import "@/components/drinks/drinkBrandDirectory.css";

const TITLE = "Guinness 0.0 prices in UK pubs";

const count = (pubs: number) => pubs.toLocaleString("en-GB");
const range = (low: number, high: number) => low === high ? formatPence(low) : `${formatPence(low)} to ${formatPence(high)}`;

const priceWithServing = ({ pence, label }: GuinnessZeroPrice) => `${formatPence(pence)} (${label.toLowerCase()})`;

function answerFor(landing: GuinnessZeroLanding, kind: "can" | "pint") {
  const { rows: [row], lowestPlace } = kind === "can" ? landing.cans : landing.pints;
  return row ? cheapestAnswer(`${kind} of Guinness 0.0 in the UK`, {
    priceGbp: row.priceGbp,
    venueName: row.venueName,
    venueSuffix: lowestPlace ? `, ${lowestPlace}` : "",
    drink: row.pintName.toLowerCase() === kind ? null : row.pintName,
    observedAt: row.observedAt,
  }) : null;
}

function faqFor(landing: GuinnessZeroLanding): { question: string; answer: string }[] {
  const can = answerFor(landing, "can");
  const pint = answerFor(landing, "pint");
  const stated = landing.servings.filter(({ label }) => label !== SIZE_NOT_STATED);
  return [
    {
      question: "How much is a Guinness 0.0 in a pub?",
      answer: `It depends on the serving. ${stated.map((row) => `${row.label}: ${range(row.lowPence, row.highPence)} at ${count(row.pubs)} pubs.`).join(" ")}`,
    },
    ...(can ? [{ question: "Where is the cheapest can of Guinness 0.0?", answer: can.text }] : []),
    ...(pint ? [{ question: "Where is the cheapest pint of Guinness 0.0?", answer: pint.text }] : []),
  ];
}

export function guinnessZeroMetadata(landing: GuinnessZeroLanding): Metadata {
  const title = checkedTitle(TITLE, [landing.newestOn]);
  const description = `${answerFor(landing, "can")?.text ?? ""} ${count(landing.totalPubs)} UK pubs list a Guinness 0.0 price.`.trim();
  return {
    title,
    description,
    alternates: { canonical: GUINNESS_ZERO_ROUTE },
    openGraph: { title, description, type: "website", url: GUINNESS_ZERO_ROUTE },
    twitter: { card: "summary_large_image", title, description },
  };
}

/** One alcohol-free drink across the UK. Each serving keeps its own prices. */
export default function GuinnessZeroPage({ landing }: { landing: GuinnessZeroLanding }) {
  const answer = answerFor(landing, "can") ?? answerFor(landing, "pint");
  const lists = [
    { id: "cans", heading: "Cheapest cans", list: landing.cans },
    { id: "pints", heading: "Cheapest pints", list: landing.pints },
  ].filter(({ list }) => list.rows.length > 0);

  return (
    <main id="main" className="drinkBrandLanding" data-pub-guide="">
      <GuidePubClicks />
      <JsonLd
        data={pricedLandingJsonLd({
          breadcrumb: [{ name: "Map", path: "/map" }, { name: "Guinness 0.0", path: GUINNESS_ZERO_ROUTE }],
          listName: "Cheapest cans of Guinness 0.0 in UK pubs",
          rows: landing.cans.rows,
          faq: faqFor(landing),
        })}
      />
      <SiteNav />
      <div className="drinkBrandDirectory">
        <Screen
          as="section"
          className="drinkBrandDirectory__screen"
          kicker="Guinness 0.0"
          title={TITLE}
          titleId="drink-brand-heading"
          lede={answer ? (
            <span className="drinkBrandDirectory__from">
              <CheapestAnswerText answer={answer} />
              {landing.cans.tiedLowest > 1 ? ` ${count(landing.cans.tiedLowest)} pubs list one at that price.` : null}
            </span>
          ) : undefined}
          primary={<PendingLink href="/map?drink=alcohol-free">Alcohol-free drinks on the map</PendingLink>}
        >
          <p className="drinkBrandDirectory__summary">
            {count(landing.totalPubs)} pubs list a Guinness 0.0. Servings differ, so each price shows its own.
          </p>

          <section className="drinkBrandDirectory__prices" aria-labelledby="serving-heading">
            <div className="drinkBrandDirectory__sectionHead">
              <h2 id="serving-heading">Price by serving</h2>
            </div>
            <table className="drinkServings" aria-labelledby="serving-heading">
              <thead>
                <tr><th scope="col">Serving</th><th scope="col">Pubs</th><th scope="col">Price</th></tr>
              </thead>
              <tbody>
                {landing.servings.map((row) => (
                  <tr key={row.label}>
                    <th scope="row">{row.label}</th>
                    <td>{count(row.pubs)}</td>
                    <td>
                      {range(row.lowPence, row.highPence)}
                      {row.medianPence === null ? null : <span className="drinkServings__middle">Middle price {formatPence(row.medianPence)}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="drinkServings__note">Some menus give a size but don&rsquo;t say can or bottle.</p>
          </section>

          {lists.map(({ id, heading, list }) => (
            <section key={id} className="drinkBrandDirectory__prices" aria-labelledby={`${id}-heading`}>
              <div className="drinkBrandDirectory__sectionHead">
                <h2 id={`${id}-heading`}>{heading}</h2>
                <span className="drinkBrandDirectory__sectionCount">{pricedLandingCountLabel(list.total, list.rows.length)}</span>
              </div>
              <PricedLandingRows rows={list.rows} pintBand={false} />
            </section>
          ))}

          {landing.towns.length > 0 ? (
            <section className="drinkBrandDirectory__prices" aria-labelledby="town-heading">
              <div className="drinkBrandDirectory__sectionHead">
                <h2 id="town-heading">By town</h2>
              </div>
              {landing.towns.map((town) => (
                <details key={town.name} className="drinkTown">
                  <summary>
                    <span className="drinkTown__name">{town.name}</span>
                    <span className="drinkTown__from">{pricedLandingCountLabel(town.total, town.total)}, from {priceWithServing(town.pubs[0]!.price)}</span>
                  </summary>
                  <ul role="list">
                    {town.pubs.map(({ id, name, street, price }) => (
                      <li key={id}>
                        <Link prefetch={false} href={`/pubs/${encodeURIComponent(id)}#ledger`}>{street ? `${name}, ${street}` : name}</Link>
                        <span>{priceWithServing(price)}</span>
                      </li>
                    ))}
                  </ul>
                </details>
              ))}
            </section>
          ) : null}

          <nav className="drinkBrandDirectory__areas" aria-label="More drink prices">
            <h2>More prices</h2>
            <ul>
              <li><Link prefetch={false} href="/drink/guinness">Cheapest Guinness pints in London</Link></li>
            </ul>
          </nav>
        </Screen>
      </div>
    </main>
  );
}
