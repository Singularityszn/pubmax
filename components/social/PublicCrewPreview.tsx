"use client";

import type { SocialCrewPreviewDTO, SocialCrewPublicPreviewDTO } from "@/lib/socialCrew";
import CrawlJoinAction, { type CrawlJoinState } from "@/components/social/CrawlJoinAction";
import ReportPerson from "@/components/social/ReportPerson";
import { crawlMeetingClosure } from "@/lib/crawlMeetingPlace";
import { displayHandle } from "@/lib/handleDisplay";
import {
  STILL_TRUE_JOIN_LABEL,
  STILL_TRUE_SMALL_PRINT,
  stillTrueHeadcountLines,
  stillTrueListedLine,
} from "@/lib/openCrawl";
import { crewStartsCaption } from "@/lib/socialCrewsUi";
import {
  formatOpenCrawlShareSpendBand,
  openCrawlShareAreaLine,
  openCrawlSharePlacesLine,
} from "@/lib/openCrawlShareCard";
import { closedPubLine } from "@/lib/verifiedClosedPubs";

export type SharedCrawlPreview = SocialCrewPreviewDTO & { crewId: string };

export default function PublicCrewPreview({
  preview,
  joinState,
  busy,
  refreshing = false,
  problem,
  onAskToJoin,
  onCancel,
}: {
  preview: SocialCrewPublicPreviewDTO | SharedCrawlPreview;
  joinState: CrawlJoinState;
  busy: boolean;
  refreshing?: boolean;
  problem: string;
  onAskToJoin: () => void;
  onCancel?: () => void;
}) {
  const starts = crewStartsCaption(preview.startsAt);
  const listedCrawl = preview.kind === "public" ? preview : null;
  const area = openCrawlShareAreaLine(listedCrawl?.area ?? null);
  const meetingName = preview.kind === "public" ? preview.meetingPoint.name : preview.stopVenueName;
  const closure = preview.kind === "public" ? preview.meetingPubClosure : crawlMeetingClosure(preview.stopVenueId, preview.startsAt);
  const night = listedCrawl?.stillTrue ?? null;
  const places = night ? null : openCrawlSharePlacesLine(listedCrawl?.placesLeft ?? null);
  const band = night || !listedCrawl?.spendBand ? null : formatOpenCrawlShareSpendBand(listedCrawl.spendBand);
  const headcount = night && !refreshing ? stillTrueHeadcountLines(night) : [];
  const listed = night ? stillTrueListedLine(night.listedPint) : null;
  return (
    <>
      <header className="crewPage__head">
        <h1>{preview.title}</h1>
        <p className="crewPage__meta">
          {preview.hostHandle ? <span>{displayHandle(preview.hostHandle)}</span> : null}
          {starts ? <time dateTime={preview.startsAt}>{starts}</time> : null}
        </p>
      </header>

      {meetingName ? <section aria-labelledby="public-crew-meeting-point">
        <h2 id="public-crew-meeting-point" className="crews__title">
          {closure ? "Meeting pub" : "Meet at"}
        </h2>
        <p className="crews__note">
          {closure ? closedPubLine(meetingName, closure) : meetingName}
          {area && !closure ? ` · ${area}` : null}
        </p>
        {places || band ? (
          <p className="crews__muted">{[places, band].filter(Boolean).join(" · ")}</p>
        ) : null}
        {headcount.length > 0 ? <p className="crews__note">{headcount.join(" ")}</p> : null}
        {listed ? <p className="crews__note">{listed}</p> : null}
        {night ? <p className="crews__muted">{STILL_TRUE_SMALL_PRINT}</p> : null}
      </section> : null}

      {problem ? (
        <p className="crews__problem" role="alert">
          {problem}
        </p>
      ) : null}

      <CrawlJoinAction
        state={joinState}
        acceptsRequests={preview.acceptsRequests}
        busy={busy}
        label={night ? STILL_TRUE_JOIN_LABEL : undefined}
        onRequest={onAskToJoin}
        onCancel={onCancel}
      />
      {preview.hostHandle ? <ReportPerson handles={[preview.hostHandle]} /> : null}
    </>
  );
}
