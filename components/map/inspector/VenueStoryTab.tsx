import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { BookOpen, ExternalLink } from "lucide-react";
import { PintPriceBadge } from "@/components/PriceBadge";
import { useStaggeredRead } from "@/lib/useStaggeredRead";

import { ClaimBadge } from "@/components/map/venueInspectorBits";
import { discardBody } from "@/lib/responseBody";
import { formatPrice, type Venue } from "@/lib/venues";
import { buildVenueClaims } from "@/lib/curation";
import { factCredit, heritageSourceLabel, OUR_NOTE } from "@/lib/historicFilter";
import DataCreditsLink from "@/components/legal/DataCreditsLink";
import { heritageReadLabel, sanitizeHeritageFacts, type HeritageFact } from "@/lib/heritageFacts";
import { presentableNightOutPlaceDescription as presentableDescription } from "@/lib/nightOutPlaceContract.mjs";
import { heritageFactNamesAYear } from "@/lib/crawlBingo";
import { noteCrawlBingoAction } from "@/lib/crawlBingoNightLog";
import type { DropWithPhotos } from "@/components/map/usePintDrops";
import { bandsForVenueIn } from "@/lib/storyBandVenueProximity";
import type { StoryBand } from "@/lib/storyBands";
import { nearestLandmarksIn } from "@/lib/landmarkVenueProximity";
import type { Landmark } from "@/lib/landmarks";
import { curatedCrawlsForBandIn, placeStoryMapHrefIn as placeStoryMapHref } from "@/lib/curatedCrawlStoryLinks";
import type { CuratedCrawl } from "@/lib/curatedCrawls";
import type { CityId } from "@/lib/cities";
import type { TabKey } from "@/lib/venueInspectorTabs";
import { lazyPanel } from "@/components/map/lazyPanel";
import {
  isPubVenueKind,
  venueKindNoun,
} from "@/lib/venueKindFilters";

const VisitReportPanel = lazyPanel(
  () => import("@/components/visits/VisitReportPanel"),
  "Visit notes did not open. Check your signal.",
);

export default function VenueStoryTab({
  venue,
  tab,
  drops,
  cityId,
  cityLandmarks,
  cityStoryBands,
  cityCuratedCrawls,
  revealRecord = false,
  revealRecordLate = false,
  ask = null,
}: {
  venue: Venue;
  tab: TabKey;
  drops: DropWithPhotos[];
  cityId: CityId;
  cityLandmarks: Landmark[];
  cityStoryBands: StoryBand[];
  cityCuratedCrawls: CuratedCrawl[];
  revealRecord?: boolean;
  revealRecordLate?: boolean;
  /** The Ask section: a question about the pub sits with its history. */
  ask?: React.ReactNode;
}) {
  // The distinct, provenance-stamped claim list for the inspected venue.
  // Editorial Sourced claims and contributor/anecdote drops stay separate.
  const claims = useMemo(() => buildVenueClaims(venue.curation, drops), [venue.curation, drops]);
  const venueNoun = venueKindNoun(venue.kind);

  // The scraped `description` is third-party AI marketing slop for the large
  // majority of venues ("Welcome to the X pub!", "vibrant atmosphere"). Guard
  // the render seam: slop resolves to null so the honest empty state below takes
  // over, and only genuine notes ever reach the page. Never edits the data.
  const description = useMemo(() => presentableDescription(venue.description), [venue.description]);

  // Place stories (Wave D): which curated corridors pass through this venue,
  // plus nearby landmark names for the Lore "Around here" section.
  const placeStories = useMemo(
    () => bandsForVenueIn(venue, cityStoryBands, cityLandmarks),
    [venue, cityStoryBands, cityLandmarks],
  );
  const aroundHere = useMemo(
    () => nearestLandmarksIn([venue.longitude, venue.latitude], 3, 0.75, cityLandmarks),
    [venue.latitude, venue.longitude, cityLandmarks],
  );

  // Passive cited heritage (H1): the facts this venue carries "on record", read
  // straight off GET /api/heritage so the story reads without interrogating the
  // Landlord. Server-payload only — every fact is validated + de-duped through
  // the pure sanitiser; nothing here is ever invented. Fail-soft on any error
  // (never throws, never blocks the tab), and an AbortController both cancels
  // the in-flight fetch and guards against a stale venue's facts on venue switch.
  const [heritage, setHeritage] = useState<{
    status: "loading" | "ready" | "degraded";
    facts: HeritageFact[];
  }>({ status: "loading", facts: [] });
  const heritageFacts = heritage.facts;
  // Which pub the held facts are ABOUT. Adopted during render, so the wait
  // before the next pub's read never shows the previous pub's facts.
  const [heritageFor, setHeritageFor] = useState(venue.id);
  if (heritageFor !== venue.id) {
    setHeritageFor(venue.id);
    setHeritage({ status: "loading", facts: [] });
  }
  const heritageReady = useStaggeredRead(3, venue.id);
  useEffect(() => {
    if (!heritageReady) return;
    const controller = new AbortController();
    (async () => {
      try {
        const res = await fetch(
          `/api/heritage?venueId=${encodeURIComponent(venue.id)}&venueName=${encodeURIComponent(
            venue.name,
          )}`,
          { signal: controller.signal, headers: { accept: "application/json" } },
        );
        if (!res.ok) {
          discardBody(res);
          throw new Error("Heritage read failed");
        }
        const body = (await res.json()) as { status?: unknown; facts?: unknown };
        const facts = sanitizeHeritageFacts(body.facts);
        if (controller.signal.aborted) return;
        setHeritage((current) => {
          const status = body.status === "ready" && Array.isArray(body.facts) ? "ready" : "degraded";
          return { status, facts: status === "ready" ? facts : sanitizeHeritageFacts([...current.facts, ...facts]) };
        });
      } catch {
        if (!controller.signal.aborted) setHeritage((current) => ({ ...current, status: "degraded" }));
      }
    })();
    return () => controller.abort();
  }, [heritageReady, venue.id, venue.name]);

  // Pub crawl bingo (lib/crawlBingo.ts): opening this tab reads the pub's
  // history card, and a dated fact on it is the oldest thing in the pub.
  useEffect(() => {
    if (tab !== "story") return;
    noteCrawlBingoAction("historyCard", venue.id);
    if (heritageFacts.some((fact) => heritageFactNamesAYear(fact.fact))) noteCrawlBingoAction("oldest", venue.id);
  }, [tab, venue.id, heritageFacts]);

  return (
    <div
      role="tabpanel"
      id="venuePanel-story"
      aria-labelledby="venueTab-story"
      className="venueTabPanel"
      hidden={tab !== "story"}
    >
      <VisitReportPanel
        venueId={venue.id}
        venueName={venue.name}
        active={tab === "story"}
      />

      {/* Passive cited heritage ("On record") — H1. Above the description so the
          facts a venue carries land the instant the tab opens. Every fact wears
          its source chip + citation; provenance-honest, server-payload only. */}
      {heritageFacts.length > 0 ? (
        <section className="heritageOnRecord" aria-labelledby="on-record-title">
          <div className="inspectorTitle">
            <BookOpen size={16} />
            <span id="on-record-title">On record</span>
          </div>
          <ul className="heritageFactList">
            {heritageFacts.map((fact, index) => (
              <li
                key={`${fact.source}-${index}`}
                className="heritageFact"
                data-source={fact.source}
              >
                <p className="heritageFactText">{fact.fact}</p>
                <div className="heritageFactMeta">
                  <span className="heritageSourceChip" data-source={fact.source}>
                    {fact.source === "seed" || fact.paraphrase ? OUR_NOTE : heritageSourceLabel(fact.source)}
                  </span>
                  {heritageReadLabel(fact.observedAt) ? (
                    <span className="heritageFactRead">{heritageReadLabel(fact.observedAt)}</span>
                  ) : null}
                  {fact.sourceRef ? (
                    <a
                      className="heritageFactCite"
                      href={fact.sourceRef}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={fact.source === "nhle" ? () => noteCrawlBingoAction("listed", venue.id) : undefined}
                    >
                      {(fact.source === "seed" || fact.paraphrase || fact.source === "wikidata") && factCredit(fact).kind !== "cited"
                        ? "Read more"
                        : "Source"}
                      <ExternalLink size={14} />
                    </a>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
          <p className="heritageCredits">
            <DataCreditsLink />
          </p>
        </section>
      ) : null}
      {description ? (
        <div
          className={revealRecord ? "venueRevealRecord" : undefined}
          data-reveal-delay={revealRecord && !revealRecordLate ? "3" : undefined}
        >
          <p className="description">{description}</p>
          {venue.storySourceUrl ? (
            <a
              className="heritageFactCite"
              href={venue.storySourceUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              Story source
              <ExternalLink size={14} />
            </a>
          ) : null}
        </div>
      ) : heritageFacts.length === 0 && heritage.status === "ready" ? (
        <p className="description muted">
          {isPubVenueKind(venue.kind)
            ? // The Pint Drop door is on the Prices tab, not below this line, so
              // the sentence names the tab (launch UX micro-fix 6).
              `No heritage note for ${venue.name} yet. Know a story passed down about it? Open the Prices tab and log it with a Pint Drop.`
            : `No sourced story has been added for this ${venueNoun}.`}
        </p>
      ) : null}
      {heritage.status !== "ready" ? (
        <p className="description muted" role="status">
          {heritage.status === "degraded"
            ? "We couldn't check all the heritage notes. Please try again."
            : `Checking heritage notes for this ${venueNoun}.`}
        </p>
      ) : null}
      {claims.length > 0 ? (
        <div className="claimList">
          {claims.map((claim, index) => (
            <div key={`${claim.kind}-${index}`} className="claimCard">
              <div className="claimHead">
                <span className="claimEra">{claim.era ?? claim.label}</span>
                <ClaimBadge kind={claim.kind} />
              </div>
              <p>{claim.content}</p>
              {claim.sourceRef ? (
                <a href={claim.sourceRef} target="_blank" rel="noreferrer">
                  {claim.label}
                  <ExternalLink size={14} />
                </a>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}

      {ask}

      {/* Place stories / Around here (Wave D) — user-facing copy uses
          "Place stories", never internal corridor jargon. */}
      <section className="placeStories" aria-labelledby="place-stories-title">
        <div className="inspectorTitle">
          <BookOpen size={16} />
          <span id="place-stories-title">Place stories</span>
        </div>
        <p className="placeStoriesLead">What should I know about this place?</p>
        {placeStories.length === 0 ? (
          <p className="description muted">
            No Place stories pass through {venue.name}{" "}yet. Open Place stories
            on the map, or ask Pub Pal.
          </p>
        ) : (
          <div className="placeStoryList">
            {placeStories.map((band) => {
              const source = band.sources[0];
              const storyCrawls = curatedCrawlsForBandIn(band.id, cityCuratedCrawls);
              const primaryCrawl = storyCrawls[0];
              return (
                <article key={band.id} className="placeStoryCard">
                  <h4 className="placeStoryTitle">{band.title}</h4>
                  <p className="placeStoryCopy">{band.copy}</p>
                  <div className="placeStoryActions">
                    <Link<string>
                      className="placeStoryWalk"
                      href={placeStoryMapHref(
                        band.id,
                        primaryCrawl?.id,
                        cityId,
                        cityCuratedCrawls,
                      )}
                    >
                      Walk this story
                    </Link>
                    {primaryCrawl ? (
                      <Link
                        className="placeStoryCrawl"
                        href={`/crawls#${encodeURIComponent(primaryCrawl.id)}`}
                      >
                        {primaryCrawl.name}
                      </Link>
                    ) : null}
                    {source ? (
                      <a
                        className="placeStorySource"
                        href={source.url}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {source.label}
                        <ExternalLink size={14} />
                      </a>
                    ) : null}
                  </div>
                </article>
              );
            })}
          </div>
        )}
        {aroundHere.length > 0 ? (
          <div className="aroundHere">
            <p className="aroundHereLabel">Around here</p>
            <ul className="aroundHereList">
              {aroundHere.map(({ landmark, km }) => (
                <li key={landmark.id}>
                  <span>{landmark.name}</span>
                  <small>{km < 0.1 ? "<100 m" : `${km.toFixed(1)} km`}</small>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </section>

      <div className="priceList">
        {venue.prices.slice(0, 6).map((price) => (
          <div key={price.app_price_id}>
            <span>{price.pint_name}</span>
            {price.price_gbp === null ? (
              <span>{formatPrice(null)}</span>
            ) : (
              <PintPriceBadge priceGbp={price.price_gbp} venueId={venue.id} />
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
