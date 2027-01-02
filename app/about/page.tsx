import { headers } from "next/headers";
import Link from "next/link";
import PendingLink from "@/components/nav/PendingLink";
import DataCreditsLink from "@/components/legal/DataCreditsLink";

import PriceBadge from "@/components/PriceBadge";
import JsonLd from "@/components/seo/JsonLd";
import SiteNav from "@/components/nav/SiteNav";
import Screen from "@/components/ui/screen";
import { BRAND_NAME } from "@/lib/brandNaming";
import { loadAboutFigures } from "@/lib/aboutFigures.server";
import { buildLeagueTable, indexSummary, PINT_INDEX_NOT_READY_LINE, pintIndexLeagueReady } from "@/lib/pintIndex";
import { averageBasePhrase } from "@/lib/pricedPubCount";
import { PUB_LIST_BASE } from "@/lib/pubListBase";
import { priceBand } from "@/lib/priceBand";
import { loadPublicPintIndexSnapshot } from "@/lib/publicPintIndexSnapshot.server";
import { pintIndexMonthLabel } from "@/lib/pintIndexArchive";
import { loadPintIndexArchive } from "@/lib/pintIndexSnapshot.server";
import { HELLO_EMAIL, HELLO_MAILTO } from "@/lib/siteContact";
import { SITE_ORGANIZATION_ID, SITE_WEBSITE_ID } from "@/lib/siteJsonLd";
import { SITE_PRODUCT_DESCRIPTION } from "@/lib/siteProductCopy";
import { loadUkDirectoryCoverage } from "@/lib/ukDirectoryCoverage.server";
import { UK_NATIONAL_ENTRY_LABEL, UK_NATIONAL_MAP_HREF } from "@/lib/ukNationalBrowse";
import { infoPageMetadata } from "@/lib/infoPageMetadata";

import "./about.css";

// /about — the founder story surface (PRD_SEARCH_GROWTH S4.5). One page that triples as: (1) the
// "why PUBMAXX exists" narrative, (2) a press bio + press kit, and (3) an
// investor link surface. Server component, zero client JS — it renders once
// from the bundled datasets and the site's design tokens.
//
// Provenance rule (CONTEXT.md / PRODUCT.md): every number in the traction band
// is computed from the same data the map reads (lib/aboutStats), at build in
// production (lib/aboutFigures.server.ts)
// — no invented users, revenue, or growth metrics. The prose sticks to public
// product decisions and founder-led wording already on this page; no invented
// biography, co-founder names, or fake counts (docs/VOICE.md).
//
// The founder story ("Why I built it") is the founder's own reason, in his own
// earlier words (docs/VOICE.md, before/after row 11) with the dash taken out.
// Its one figure, the round of four, is arithmetic on the average listed pint
// loadAboutStats already returns; nothing in it is typed in. It names no
// cheapest pint. The traction section takes that minimum from loadAboutStats,
// which reads the map card's recent London ranking (lib/cheapestHunt.server.ts).
// Its Pub Pal lines say only what the Pal code does: a memory exists only once the
// person confirms its card (lib/palMemoryProposal.server.ts), a food need is a
// kind of its own (food_preference, lib/palMemoryKinds.mjs), and a new fact
// can offer to update an old one (lib/palMemoryRelation.ts).

const PAGE_TITLE = "About";
const PAGE_DESCRIPTION =
  `${SITE_PRODUCT_DESCRIPTION} Free to browse. Nobody pays to rank.`;

export const metadata = infoPageMetadata("/about", PAGE_TITLE, PAGE_DESCRIPTION);

// One address for the whole site (lib/siteContact.ts) — /about, /privacy and
// /terms must never quote different inboxes, and only this one is monitored.

function fmtInt(n: number): string {
  return new Intl.NumberFormat("en-GB").format(n);
}

function fmtGbp(n: number | null): string {
  if (n === null) return "–";
  return new Intl.NumberFormat("en-GB", {
    style: "currency",
    currency: "GBP",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(n);
}

/** A figure inside a sentence: the data face, in ink, with no tile around it. */
function Figure({ children }: { children: string }) {
  return <span className="aboutFigure">{children}</span>;
}

/** A pint price in a sentence wears its band, like every pint price. The
    punctuation after it stays on its line. */
function Pint({ gbp, after }: { gbp: number | null; after: string }) {
  return (
    <span className="aboutPint">
      <PriceBadge band={priceBand(gbp)}>{fmtGbp(gbp)}</PriceBadge>
      {after}
    </span>
  );
}

/** How many pints the founder story's round holds. */
const ROUND_SIZE = 4;

/**
 * A round of four at the average listed pint, rounded to pence, or null when
 * there is no average. A round total is not a pint price, so it is printed as
 * a plain figure and never wears a price band.
 */
function roundOfFour(averagePint: number | null): number | null {
  if (averagePint === null || !Number.isFinite(averagePint) || averagePint <= 0) return null;
  return Math.round(averagePint * ROUND_SIZE * 100) / 100;
}

export default async function AboutPage() {
  const [{ stats, totals }, pintIndexSnapshot, editions] = await Promise.all([
    // A failed price read prints an unavailable line, never zeros. The totals are
    // the ones the landing page and its share card print.
    loadAboutFigures(),
    loadPublicPintIndexSnapshot(),
    loadPintIndexArchive().catch(() => []),
  ]);
  const leagueReady = pintIndexLeagueReady(pintIndexSnapshot);
  const latestMonth = editions.find((edition) => edition.observations.length > 0)?.archive.month;
  const pintIndexRows = pintIndexSnapshot
    ? buildLeagueTable(pintIndexSnapshot)
    : [];
  const pintIndexSummary = indexSummary(pintIndexRows);
  const ukCoverage = loadUkDirectoryCoverage();
  const round = stats ? roundOfFour(stats.averagePint) : null;
  const nonce = (await headers()).get("x-nonce") ?? undefined;

  // The root layout publishes both referenced identities.
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "AboutPage",
    name: `${PAGE_TITLE} ${BRAND_NAME}`,
    description: PAGE_DESCRIPTION,
    url: "https://pubmaxxing.com/about",
    isPartOf: { "@id": SITE_WEBSITE_ID },
    about: { "@id": SITE_ORGANIZATION_ID },
  };

  return (
    <main id="main" className="aboutPage">
      {/* JSON-LD is inert data, not executable script. It goes through the ONE
          hardened injector (components/seo/JsonLd), which escapes every
          HTML-significant character before the body is inlined, so a future
          dynamic field here can never break out of the script element. */}
      <JsonLd data={jsonLd} nonce={nonce} />

      {/* Wordmark + way out: same SiteNav shell as /pint-index and /plan. */}
      <SiteNav />

      {/* The launch head (docs/design/LAUNCH_SCREENS.md): kicker, the founder
          line, one lede and ONE primary. The story sections ride under it. */}
      <Screen
        as="section"
        className="aboutHero"
        title={<>About PUBMAXX</>}
        titleId="about-title"
        lede={
          <>
            Find a pub, check its prices and send your friends a plan.
          </>
        }
        primary={<PendingLink href="/map">Open the map</PendingLink>}
        secondary={<a href={HELLO_MAILTO}>Contact</a>}
      >

      {/* The founder story, first person and signed. It answers why the app
          exists before the page explains what it does. */}
      <section className="aboutSection" aria-labelledby="why">
        <h2 id="why" className="aboutH2">Why I built it</h2>
        <p className="aboutBody">
          I wanted a cheap pint near work. It took Google Maps, other maps and ChatGPT to find one. So I put pubs, prices and plans in one app.
        </p>
        {round !== null && stats ? (
          <p className="aboutBody">
            Taking the lowest pint price at {fmtInt(stats.pubsTracked)}{" "}
            {stats.pubsTracked === 1 ? "pub" : "pubs"} in {PUB_LIST_BASE}, a round of four costs <Figure>{fmtGbp(round)}</Figure> on average.
          </p>
        ) : null}
        <p className="aboutBody">
          I build PUBMAXX on my own, with AI coding agents.
        </p>
        <p className="aboutBody">
          <Link prefetch={false} href="/pal" className="aboutLink">
            Pub&nbsp;Pal
          </Link>{" "}
          finds you a pub or plans a route. You can type or talk to it.
        </p>
        <p className="aboutBody">
          It asks before it remembers anything, such as that you&rsquo;re vegetarian. You can correct or delete any memory.
        </p>
        <p className="aboutBody">It&rsquo;s free. No pub can pay to rank higher.</p>
        <p className="aboutFounderSig">Karan Manoharan, founder of PUBMAXX</p>
      </section>

      <section className="aboutSection" aria-labelledby="map">
        <h2 id="map" className="aboutH2">What the map does</h2>
        <p className="aboutBody">{SITE_PRODUCT_DESCRIPTION}</p>
        <p className="aboutBody">
          Read pub histories. Share a plan with each stop and the walking route.
        </p>
        <p className="aboutBody">
          You can browse, save pubs and plan a crawl on this device without an account. Sign in to keep the crawl, invite friends, sync saves, log prices and use Social.
        </p>
        <p className="aboutBody">
          You can also find coffee, food and alcohol-free drinks.
        </p>
      </section>

      <section className="aboutSection" aria-labelledby="fights">
        <h2 id="fights" className="aboutH2">How we handle prices</h2>
        <details className="aboutDisclosure">
          <summary>Prices and coverage</summary>
        <ul className="aboutEthos">
          <li>
            <strong>Wetherspoons prices.</strong> Their web menus don&rsquo;t give drink prices for each pub. Where we have no price, we say so.
          </li>
          <li>
            <strong>Coverage varies by city.</strong> We started with listed
            prices in London.{" "}
            {ukCoverage ? (
              <>
                The UK directory has {fmtInt(ukCoverage.pubListings)} pubs
                and {fmtInt(ukCoverage.barListings)} bars from OpenStreetMap.{" "}
              </>
            ) : null}
            We may not have a listed pub&rsquo;s prices or know if it&rsquo;s open.{" "}
            <Link<string> prefetch={false} href={UK_NATIONAL_MAP_HREF} className="aboutLink">
              {UK_NATIONAL_ENTRY_LABEL}
            </Link>
          </li>
          <li>
            <strong>The price order is not for sale.</strong> Nothing is sponsored today. Any future sponsorship will be labelled and kept out of the price order.
          </li>
          <li>
            <strong>You choose what to share.</strong> Your nights are private unless you share them. Rewards and rankings never depend on how much you drink.
          </li>
        </ul>
        </details>
      </section>

      <section className="aboutSection" aria-labelledby="team">
        <h2 id="team" className="aboutH2">Who builds it</h2>
        <p className="aboutBody">
          PUBMAXX is built by{" "}
          <a
            href="https://x.com/karansznx"
            target="_blank"
            rel="noreferrer"
            className="aboutLink"
          >
            Karan Manoharan
          </a>
          .
        </p>
      </section>

      {/* ── Traction / numbers (real, computed at request time). One
          sentence of figures, not a grid of KPI tiles. ──────────── */}
      <section className="aboutSection" aria-labelledby="traction">
        <h2 id="traction" className="aboutH2">By the numbers</h2>
        {stats ? (
          <>
            <p className="aboutBody">
              {totals ? (
                <>
                  We list pint prices at <Figure>{fmtInt(totals.londonPubs)}</Figure> London pubs
                  and <Figure>{fmtInt(totals.ukDrinkPrices)}</Figure> drink prices across the UK.{" "}
                </>
              ) : null}
              <Figure>{fmtInt(stats.historicPubsCited)}</Figure> historic pubs carry
              a cited fact, and <Figure>{fmtInt(stats.citiesCovered)}</Figure> UK
              cities are live, London first. These figures come from the app&rsquo;s own public data.
            </p>
            <p className="aboutPriceLine">
              Across <Figure>{fmtInt(stats.boroughsCovered)}</Figure> London
              boroughs and neighbourhoods, {stats.cheapestPint === null ? "the dearest pint we have found in London is " : <>the cheapest London pint in the past 12 months is{" "}
              <Pint gbp={stats.cheapestPint} after="." /> The dearest pint we have found in London is{" "}</>}
              <Pint gbp={stats.dearestPint} after="." /> The average pint across{" "}
              {averageBasePhrase(stats.pubsTracked)} is{" "}
              <Pint gbp={stats.averagePint} after="," /> taken from each pub&rsquo;s cheapest pint.
            </p>
            {leagueReady ? (
              <p className="aboutBody">
                The <Link href="/pint-index" prefetch={false} className="aboutLink">London Pint Index</Link>{" "}
                uses the pint price each pub shows on our map. It can include pubs outside this list.
              </p>
            ) : null}
          </>
        ) : (
          <p className="aboutBody">Couldn&rsquo;t load prices.</p>
        )}
      </section>

      {/* ── Press appendix (kit + journalist hooks) ─────────────── */}
      <section className="aboutSection" aria-labelledby="press">
        <h2 id="press" className="aboutH2">For the press</h2>
        <details className="aboutDisclosure">
          <summary>Press details and downloads</summary>
        <dl className="aboutPressGrid">
          <div className="aboutPressRow">
            <dt>Name</dt>
            <dd>
              PUBMAXX. Website: pubmaxxing.com.
            </dd>
          </div>
          <div className="aboutPressRow">
            <dt>One line</dt>
            <dd>
              Find a pub, compare prices and share a plan. Free to use, with no paid ranking.
            </dd>
          </div>
          <div className="aboutPressRow">
            <dt>What it does</dt>
            <dd>
              Helps you choose where to go for a drink, coffee or food, see what it costs and invite people.
            </dd>
          </div>
          <div className="aboutPressRow">
            <dt>Contact</dt>
            <dd>
              <a href={HELLO_MAILTO} className="aboutLink">
                {HELLO_EMAIL}
              </a>
            </dd>
          </div>
          <div className="aboutPressRow">
            <dt>Founder</dt>
            <dd>
              Karan Manoharan
              {" · "}
              <a
                href="https://x.com/karansznx"
                target="_blank"
                rel="noreferrer"
                className="aboutLink"
              >
                X
              </a>
            </dd>
          </div>
          <div className="aboutPressRow">
            <dt>Also see</dt>
            <dd>
              <Link href="/pint-index" className="aboutLink">
                The Pint Index
              </Link>
              {" · "}
              <Link href="/historic" className="aboutLink">
                Historic pubs
              </Link>
            </dd>
          </div>
          <div className="aboutPressRow">
            <dt>Logo</dt>
            <dd className="aboutLogoLinks">
              <a href="/icon-512.png" download className="aboutLink">
                PNG (512px)
              </a>
              {" · "}
              <a href="/favicon.svg" download className="aboutLink">
                SVG mark
              </a>
            </dd>
          </div>
        </dl>

        <div aria-labelledby="press-hooks">
          <h3 id="press-hooks" className="aboutH2">
            Facts for a piece
          </h3>
          <ul className="aboutEthos">
            {leagueReady && pintIndexSnapshot && (
              <li>
                <strong>London&rsquo;s pint price league table.</strong> The
                Pint Index ranks{" "}
                <strong>{fmtInt(pintIndexSummary.boroughCount)}</strong>{" "}
                boroughs from{" "}
                <strong>{fmtInt(pintIndexSnapshot.observations.length)}</strong>{" "}
                prices across{" "}
                <strong>{fmtInt(pintIndexSummary.pubCount)}</strong> pubs.
              </li>
            )}
            {latestMonth ? (
              <li>
                <strong>Quoting a price?</strong> The{" "}
                <Link href={`/pint-index/${latestMonth}`} prefetch={false} className="aboutLink">
                  {pintIndexMonthLabel(latestMonth)} London Pint Index
                </Link>{" "}
                shows the figures for that month.
              </li>
            ) : (
              <li>{PINT_INDEX_NOT_READY_LINE}</li>
            )}
          </ul>
          <p className="aboutBody">
            <Link href="/pint-index" className="aboutLink">
              {leagueReady
                ? "See the league table"
                : "See the borough list"}
            </Link>
          </p>
        </div>
        </details>
      </section>

      <section className="aboutSection aboutCta" aria-labelledby="cta">
        <h2 id="cta" className="aboutH2">Links</h2>
        <p className="aboutBody aboutCtaRow">
          <Link prefetch={false} href="/map" className="aboutLink">
            Open the map
          </Link>
          {" · "}
          <Link prefetch={false} href="/connect" className="aboutLink">
            Connect Claude or ChatGPT
          </Link>
          {" · "}
          <a href={HELLO_MAILTO} className="aboutLink">
            Get in touch
          </a>
        </p>
      </section>

      <section className="aboutSection aboutCredits" aria-labelledby="credits">
        <h2 id="credits" className="aboutH2">Data &amp; sources</h2>
        <ul className="aboutSourceList">
          <li>
            Listed-building status comes from Historic England&apos;s National
            Heritage List for England (NHLE), &copy; Historic England, licensed
            under the{" "}
            <a
              href="https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/"
              target="_blank"
              rel="noopener noreferrer"
              className="aboutLink"
            >
              Open Government Licence v3.0
            </a>
            . Each listed building links to its official entry.
          </li>
          <li>Pub histories cite Wikipedia and Wikidata.</li>
          <li>Mapping data is &copy; OpenStreetMap contributors.</li>
          <li>
            <DataCreditsLink className="aboutLink">Every source and its licence</DataCreditsLink>
          </li>
        </ul>
      </section>
      </Screen>
    </main>
  );
}
