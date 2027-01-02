import type { Metadata } from "next";
import Link from "next/link";
import { cache } from "react";

import GuidePubClicks from "@/components/guides/GuidePubClicks";
import GuideShare from "@/components/GuideShare";
import FactCreditLine from "@/components/listing/FactCreditLine";
import SiteNav from "@/components/nav/SiteNav";
import { RowList, RowListItem } from "@/components/ui/row-list";
import Screen from "@/components/ui/screen";
import { metadataSiteName } from "@/lib/brandNaming";
import { CHALLENGE_COPY, CHALLENGE_IDS, challengeOfTheMonthAt } from "@/lib/challenges";
import { listEnabledCities } from "@/lib/cities";
import { cityMapShareUrl } from "@/lib/cityMapHref";
import { loadGuideLinks } from "@/lib/guideLinks.server";
import { cityLandingRoute } from "@/lib/cityPintLanding";
import { pubSwaps } from "@/lib/pubSwaps.server";
import { curatedCrawls } from "@/lib/curatedCrawls";
import { openWalks } from "@/lib/openWalks";
import {
  GUIDES_PATH,
  GUIDES_TITLE,
  guidePubMapHref,
  guidePubStoryHref,
  londonFamousPubs,
  pickPubOfTheWeek,
  shortGuides,
  weekStartLabel,
} from "@/lib/guides";
import { loadHistoricPubs, type HistoricPub } from "@/lib/historic";
import { landmarks } from "@/lib/landmarks";
import { listedBadge } from "@/lib/historicFilter";

import { signTrails } from "@/lib/signTrails.server";
import LondonNights, { londonNights } from "./LondonNights";
import SignSafari from "./SignSafari";
import "./guides.css";

const getNights = cache(londonNights);

export async function generateMetadata(): Promise<Metadata> {
  const nights = await getNights();
  const topics = nights.map(({ title }) => title.toLowerCase());
  const description = topics.length
    ? `Find London pubs for ${new Intl.ListFormat("en-GB").format(topics)}. Explore historic pubs and short pub walks.`
    : "Explore historic London pubs, short pub walks and the pub of the week.";
  return {
    title: GUIDES_TITLE,
    description,
    alternates: { canonical: GUIDES_PATH },
    openGraph: {
      title: GUIDES_TITLE,
      description,
      type: "website",
      url: GUIDES_PATH,
      siteName: metadataSiteName(),
      images: ["/og.png"],
    },
    twitter: {
      card: "summary_large_image",
      title: GUIDES_TITLE,
      description,
      images: ["/og.png"],
    },
  };
}

function pubMeta(pub: Pick<HistoricPub, "dateLabel" | "borough" | "listed">): string | null {
  const parts = [pub.dateLabel, pub.borough, listedBadge(pub.listed)].filter(
    (part): part is string => Boolean(part),
  );
  return parts.length > 0 ? parts.join(" · ") : null;
}

export default async function GuidesPage() {
  const now = new Date();
  const [pubs, { drinks, otherDrinks, regions }, swaps, trails, nights] = await Promise.all([
    loadHistoricPubs(), loadGuideLinks(now.getTime()), pubSwaps(), signTrails(), getNights(),
  ]);
  const pick = pickPubOfTheWeek(pubs, now);
  const monthly = challengeOfTheMonthAt(now);
  const challenges = [...CHALLENGE_IDS].sort((a, b) => Number(b === monthly) - Number(a === monthly));
  const famous = londonFamousPubs(pubs);
  const guides = shortGuides(openWalks(curatedCrawls));

  return (
    <div className="guidesPage">
      <SiteNav />
      <main id="main" className="guidesMain">
        <Screen
          as="section"
          title={GUIDES_TITLE}
          titleId="guides-title"
          answer={
            pick ? (
              <article className="guidesPick" aria-labelledby="guides-pick-name">
                <p className="guidesPickWeek">
                  Pub of the week, from {weekStartLabel(pick.weekStartsOn)}
                </p>
                <h2 id="guides-pick-name" className="guidesPickName">
                  {pick.pub.name}
                </h2>
                {pubMeta(pick.pub) ? <p className="guidesPickMeta">{pubMeta(pick.pub)}</p> : null}
                <p className="guidesPickHook">{pick.pub.hook}</p>
                <p className="guidesNote">
                  <FactCreditLine credit={pick.credit} />. The next pub on our history list follows on Monday.
                </p>
              </article>
            ) : (
              <p className="guidesNote">
                Couldn&rsquo;t load the pub of the week.
              </p>
            )
          }
          primary={
            pick ? (
              <Link<string> prefetch={false} href={guidePubMapHref(pick.pub.venueId)}>
                Open on the map
              </Link>
            ) : (
              <Link prefetch={false} href="/map">
                Open the map
              </Link>
            )
          }
          secondary={
            pick ? (
              <Link<string> prefetch={false} href={guidePubStoryHref(pick.pub.slug)}>
                Read its history
              </Link>
            ) : undefined
          }
        >
          <GuidePubClicks />
          <LondonNights sections={nights} />
          {swaps.length > 0 && (
            <section className="guidesSection" aria-labelledby="pub-swap">
              <h2 id="pub-swap" className="guidesSectionTitle">Walks to share</h2>
              <p className="guidesSectionDek">
                Send a friend a walk, and ask for one back.
              </p>
              {swaps.map(({ city, cityName, name, pub, placeHref, pubHref, walkHref }) => (
                <details key={city}>
                  <summary>{cityName} · {name} to {pub}</summary>
                  <div id={`swap-${city}`} className="guidesWalk">
                    <Link<string> prefetch={false} href={placeHref}>Start at {name}</Link>
                    <Link<string> prefetch={false} href={pubHref}>Meet at {pub}</Link>
                    <a href={walkHref} target="_blank" rel="noopener noreferrer">Open walk in Google Maps</a>
                    <GuideShare label="Share this walk" title={`Pub walk in ${cityName}`}
                      path={`/guides#swap-${city}`}
                      text={`A walk in ${cityName}: start at ${name}, then walk to ${pub}. Send me one back?`} />
                  </div>
                </details>
              ))}
            </section>
          )}

          <section className="guidesSection" aria-labelledby="guides-challenges-title">
            <h2 id="guides-challenges-title" className="guidesSectionTitle">
              Challenges
            </h2>
            <p className="guidesSectionDek">
              Finish one to earn points. The challenge of the month earns double if you finish it that month.
            </p>
            <RowList>
              {challenges.map((id) => (
                <RowListItem
                  key={id}
                  title={CHALLENGE_COPY.titles[id]}
                  meta={id === monthly ? "Challenge of the month" : undefined}
                  detail={<p className="guidesRowDetail">{CHALLENGE_COPY.deks[id]}</p>}
                />
              ))}
            </RowList>
            <p className="guidesMore">
              <Link prefetch={false} href="/u/you">
                See your progress
              </Link>
            </p>
          </section>

          <SignSafari trails={trails} />

          {guides.length > 0 ? (
            <section className="guidesSection" aria-labelledby="guides-routes-title">
              <h2 id="guides-routes-title" className="guidesSectionTitle">
                Short guides
              </h2>
              <p className="guidesSectionDek">
                Routes we picked by hand.
              </p>
              <RowList>
                {guides.map((guide) => (
                  <RowListItem
                    key={guide.id}
                    href={guide.href}
                    title={guide.name}
                    meta={`${guide.stops} stops`}
                    detail={<p className="guidesRowDetail">{guide.blurb}</p>}
                  />
                ))}
              </RowList>
              <p className="guidesMore">
                <Link prefetch={false} href="/crawls">
                  All crawl routes
                </Link>
              </p>
            </section>
          ) : null}

          {famous.length > 0 ? (
            <section className="guidesSection" aria-labelledby="guides-famous-title">
              <h2 id="guides-famous-title" className="guidesSectionTitle">
                London&rsquo;s famous pubs
              </h2>
              <RowList>
                {famous.map((pub) => (
                  <RowListItem
                    key={pub.slug}
                    href={guidePubStoryHref(pub.slug)}
                    title={pub.name}
                    meta={pubMeta(pub) ?? undefined}
                  />
                ))}
              </RowList>
              <p className="guidesMore">
                <Link prefetch={false} href="/historic">
                  Every historic pub
                </Link>
              </p>
            </section>
          ) : null}

          <section id="plan" className="guidesSection" aria-labelledby="guides-plan-title">
            <h2 id="guides-plan-title" className="guidesSectionTitle">Compare prices</h2>
            <div className="guidesMore guidesLinks">
              <Link prefetch={false} href="/pub-crawl-cost">Crawl cost calculator</Link>
              <Link prefetch={false} href="/price-pulse">London pint price trends</Link>
            </div>
            <details id="london-landmarks">
              <summary>London landmarks and nearby pubs</summary>
              <div className="guidesMore guidesLinks">
                {landmarks.toSorted((a, b) => a.name.localeCompare(b.name, "en-GB")).map(({ id, name }) => (
                  <Link key={id} prefetch={false} href={`/landmark/${id}`}>{name}</Link>
                ))}
              </div>
            </details>
            {drinks.length > 0 ? (
              <details>
                <summary>Compare London pint prices by drink</summary>
                <div className="guidesMore guidesLinks">
                  {drinks.map(({ slug, brandLabel }) => (
                    <Link key={slug} prefetch={false} href={`/drink/${encodeURIComponent(slug)}`}>
                      {brandLabel}
                    </Link>
                  ))}
                </div>
              </details>
            ) : null}
            {otherDrinks.length > 0 ? (
              <details>
                <summary>Compare wine, cocktail and coffee prices in London</summary>
                <div className="guidesMore guidesLinks">
                  {otherDrinks.map(({ slug, label }) => (
                    <Link key={slug} prefetch={false} href={`/drink/${encodeURIComponent(slug)}`}>{label}</Link>
                  ))}
                </div>
              </details>
            ) : null}
            {regions.length > 0 ? (
              <details id="regional-pubs">
                <summary>Find pint prices outside London</summary>
                {regions.map(({ city, displayName, hasPage, pubs }) => (
                  <div key={city} className="guidesMore">
                    <strong>{displayName}</strong>
                    <div className="guidesLinks">
                      {hasPage ? (
                        <Link<string> prefetch={false} href={cityLandingRoute(city)}>Cheapest pints in {displayName}</Link>
                      ) : null}
                      {pubs.map(({ id, name }) => (
                        <Link key={id} prefetch={false} href={`/pubs/${encodeURIComponent(id)}`}>{name}</Link>
                      ))}
                    </div>
                  </div>
                ))}
              </details>
            ) : null}
            <details>
              <summary>Find a pub map by city</summary>
              <div className="guidesMore guidesLinks">
                {listEnabledCities().map(({ id, displayName }) => (
                  <Link<string> key={id} prefetch={false} href={cityMapShareUrl(id)}>
                    {displayName}
                  </Link>
                ))}
              </div>
            </details>
          </section>
        </Screen>
      </main>
    </div>
  );
}
