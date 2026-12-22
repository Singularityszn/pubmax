"use client";

import Link from "next/link";
import type { Route } from "next";
import { Clock, MapPin } from "lucide-react";
import HandleAvatar from "@/components/profile/HandleAvatar";
import { PintPriceBadge } from "@/components/PriceBadge";
import { SourceCredit } from "@/components/out/SourceCredit";
import { FootballDataCredit } from "@/components/out/FootballDataCredit";
import { priceStandingFor, priceStandingFigure } from "@/lib/priceTier";
import { venueBundlePrices, venuePriceLane, venuePriceLaneEstimate, venuePriceLaneObservedGbp } from "@/lib/venuePriceLane";
import { vibesListingHref } from "@/lib/vibesHref";
import { vibesTime } from "@/lib/vibes";
import { crawlMeetingClosure } from "@/lib/crawlMeetingPlace";
import { closedPubLine } from "@/lib/verifiedClosedPubs";
import { crewPath } from "@/lib/socialCrewsUi";
import { openCrawlPlacesLeft, openCrawlPlacesLine, type OpenCrawlListing } from "@/lib/openCrawl";
import { OpenCrawlSignals } from "@/components/social/OpenCrawlSignals";
import type { WhatsOnRow } from "@/lib/whatsOn";
import type { ZonePintIndex } from "@/lib/zones";
import VibesCover, { useVibesVenue } from "./VibesCover";
import { VibesMates } from "./VibesNightRow";

export function VibesListingRow({ row, zoneIndex, distance, day }: { row: WhatsOnRow; zoneIndex: ZonePintIndex | null; distance?: string; day?: string }) {
  const venue = useVibesVenue(row.venueId ?? null);
  const bundle = venue ? venueBundlePrices(venue, zoneIndex) : {};
  const lane = venue ? venuePriceLane(venue, null, null, bundle) : null;
  const observed = lane ? venuePriceLaneObservedGbp(lane) : null;
  const estimate = venuePriceLaneEstimate(lane, bundle);
  const standing = priceStandingFor({ estimate });
  const amount = observed ?? (standing.standing === "estimate" ? standing.priceGbp : null);
  const label = observed === null ? priceStandingFigure(standing) : undefined;
  const href = vibesListingHref({ listingId: row.id, startsAt: row.startsAt, startsDate: row.startsDate }) ?? `/pubs/${encodeURIComponent(row.venueId ?? "")}` as Route;
  return <li className="vibesPickRow" data-testid="tonight-row">
    <Link<string> className="vibesPickLink" href={href} prefetch={false}>
      <VibesCover title={row.placeName} venue={venue} />
      <div className="vibesRowBody"><div className="vibesWho"><HandleAvatar handle={row.placeName} size={18} className="vibesHostAvatar" /><span>{row.placeName}</span>{amount !== null ? <PintPriceBadge priceGbp={amount} label={label ?? undefined} venueId={row.venueId} size="compact" /> : null}</div>
        <h4 className="vibesRowTitle">{row.title}</h4>
        <p className="vibesMeta"><Clock size={14} aria-hidden="true" /><span>{day ? `${day}, ` : ""}{row.startsAt ? vibesTime(row.startsAt) : row.timeEvidence ?? "Time to be confirmed"}</span></p>
        <p className="vibesMeta"><MapPin size={14} aria-hidden="true" /><span>{row.placeName}</span></p>{distance ? <p className="vibesMeta">{distance}</p> : null}
      </div>
    </Link>
    <div className="vibesCredits"><SourceCredit source={row.source} /><FootballDataCredit rowId={row.id} /></div>
  </li>;
}

export function VibesCrawlRow({ crawl, mate, distance, day }: { crawl: OpenCrawlListing; mate: boolean; distance?: string; day?: string }) {
  const venue = useVibesVenue(crawl.meetingVenueId);
  const closure = crawlMeetingClosure(crawl.meetingVenueId, crawl.startTime);
  return <li className="vibesPickRow"><Link<string> className="vibesPickLink" href={crewPath(crawl.crewId)} prefetch={false}>
    <VibesCover title={crawl.title} venue={venue} />
    <div className="vibesRowBody"><p className="vibesWho"><HandleAvatar handle={crawl.hostHandle} size={18} className="vibesHostAvatar" /><span>Hosted by {crawl.hostHandle}</span></p><h4 className="vibesRowTitle">{crawl.title}</h4><p className="vibesMeta"><Clock size={14} aria-hidden="true" /><time dateTime={crawl.startTime}>{day ? `${day}, ` : ""}{vibesTime(crawl.startTime)}</time></p><p className="vibesMeta"><MapPin size={14} aria-hidden="true" /><span>{closure ? closedPubLine(crawl.meetingVenueName, closure) : `Start: ${crawl.meetingVenueName}`}</span></p><p className="vibesMeta">{openCrawlPlacesLine(openCrawlPlacesLeft(crawl))}</p>{distance ? <p className="vibesMeta">{distance}</p> : null}<OpenCrawlSignals tags={crawl.tags} newFacesWelcome={crawl.newFacesWelcome} className="vibesMeta" />{mate ? <VibesMates handles={[crawl.hostHandle]} /> : null}<span className="vibesAsk">{openCrawlPlacesLeft(crawl) > 0 ? "Ask to join" : "Full"}</span></div>
  </Link></li>;
}
