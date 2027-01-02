"use client";

import Link from "next/link";
import type { Route } from "next";
import { Clock, MapPin } from "lucide-react";
import HandleAvatar from "@/components/profile/HandleAvatar";
import { PintPriceBadge } from "@/components/PriceBadge";
import { SourceCredit } from "@/components/out/SourceCredit";
import { FootballDataCredit } from "@/components/out/FootballDataCredit";
import { venueRowPint } from "@/lib/venueRowPint";
import { vibesListingDisplayTitle } from "@/lib/vibesListingPresentation";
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

export function VibesListingRow({ row, zoneIndex, distance, day, night }: { row: WhatsOnRow; zoneIndex: ZonePintIndex | null; distance?: string; day?: string; night: string | null }) {
  const venue = useVibesVenue(row.venueId ?? null);
  const pint = venue ? venueRowPint(venue, zoneIndex) : null;
  const detail = vibesListingHref({ listingId: row.id, startsAt: row.startsAt, startsDate: row.startsDate });
  const href = (detail ? detail + (night ? `&night=${night}` : "") : `/pubs/${encodeURIComponent(row.venueId ?? "")}`) as Route;
  return <li className="vibesPickRow" data-testid="tonight-row">
    <div className="vibesPickLink">
      <VibesCover venueId={row.venueId} title={row.placeName} venue={venue} />
      <div className="vibesRowBody">
        <h4 className="vibesRowTitle"><Link<string> href={href} prefetch={false}>{vibesListingDisplayTitle(row.title, row.startsAt ?? row.startsDate)}</Link></h4>
        <p className="vibesMeta"><Clock size={14} aria-hidden="true" /><span>{day ? `${day}, ` : ""}{row.startsAt ? vibesTime(row.startsAt) : row.timeEvidence ?? "Time not set yet"}</span></p>
        <div className="vibesMeta vibesMeta--priced"><MapPin size={14} aria-hidden="true" /><span>{row.placeName}</span>{pint ? <PintPriceBadge priceGbp={pint.priceGbp} label={pint.label} venueId={row.venueId} size="compact" /> : null}</div>{distance ? <p className="vibesMeta">{distance}</p> : null}
        {row.kind === "sport" && row.confidence === "derived" ? <p className="vibesMeta">Ask the pub if it is showing</p> : null}
      </div>
    </div>
    <div className="vibesCredits"><SourceCredit source={row.source} /><FootballDataCredit rowId={row.id} /></div>
  </li>;
}

export function VibesCrawlRow({ crawl, mate, distance, day }: { crawl: OpenCrawlListing; mate: boolean; distance?: string; day?: string }) {
  const venue = useVibesVenue(crawl.meetingVenueId);
  const closure = crawlMeetingClosure(crawl.meetingVenueId, crawl.startTime);
  return <li className="vibesPickRow"><div className="vibesPickLink">
    <VibesCover venueId={closure ? null : crawl.meetingVenueId} title={crawl.title} venue={closure ? null : venue} />
    <div className="vibesRowBody"><p className="vibesWho"><HandleAvatar handle={crawl.hostHandle} size={18} className="vibesHostAvatar" /><span>Hosted by {crawl.hostHandle}</span></p><h4 className="vibesRowTitle"><Link<string> href={crewPath(crawl.crewId)} prefetch={false}>{crawl.title}</Link></h4><p className="vibesMeta"><Clock size={14} aria-hidden="true" /><time dateTime={crawl.startTime}>{day ? `${day}, ` : ""}{vibesTime(crawl.startTime)}</time></p><p className="vibesMeta"><MapPin size={14} aria-hidden="true" /><span>{closure ? closedPubLine(crawl.meetingVenueName, closure) : `Start: ${crawl.meetingVenueName}`}</span></p><p className="vibesMeta">{openCrawlPlacesLine(openCrawlPlacesLeft(crawl))}</p>{distance ? <p className="vibesMeta">{distance}</p> : null}<OpenCrawlSignals tags={crawl.tags} newFacesWelcome={crawl.newFacesWelcome} className="vibesMeta" />{mate ? <VibesMates handles={[crawl.hostHandle]} /> : null}<span className="vibesAsk">{openCrawlPlacesLeft(crawl) > 0 ? "Ask to join" : "Full"}</span></div>
  </div></li>;
}
