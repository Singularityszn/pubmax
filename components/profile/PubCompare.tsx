"use client";

import type { Route } from "next";
import Link from "next/link";
import { useEffect, useState } from "react";

import { useAuth } from "@/components/auth/AuthProvider";
import { usePublicProfileCard } from "@/components/auth/usePublicProfileCard";
import { useViewerHandle } from "@/components/auth/useViewerHandle";
import PubRow from "@/components/pubs/PubRow";
import { Button } from "@/components/ui/button";
import EmptyState from "@/components/ui/empty-state";
import ReadUnavailable from "@/components/ui/read-unavailable";
import { RowList } from "@/components/ui/row-list";
import { profilePath } from "@/lib/appLink";
import { authedFetch } from "@/lib/authedFetch";
import { cityIdFromVenueId, isNationalBaseVenueId } from "@/lib/cityVenueIds";
import { PLAN_MANUAL_ENTRY_HREF } from "@/lib/mapArrivalParams";
import { myListPath } from "@/lib/myListTabs";
import { planPubReturnPath } from "@/lib/planAccountGate";
import { matesPick, meetingPub } from "@/lib/pubCompare";
import { passportDayLabel, type PassportVenue } from "@/lib/profilePassport";
import { discardBody } from "@/lib/responseBody";
import { socialPubRankingPayload, type SocialPubRankingEntry } from "@/lib/socialPubRankings";
import type { ZonePintIndex } from "@/lib/zones";

import PairedFaces from "./PairedFaces";
import { usePassportRead, type PassportBeenRead, type PassportOverlapRead } from "./PassportData";

import "./pubCompare.css";

const nameOf = (venue: PassportVenue) => venue.venueName || "A pub";

/** The viewer's own places. The page works without them, so a failed read only leaves the numbers off. */
function useOwnPlaces(): ReadonlyMap<string, number> {
  const { user } = useAuth();
  const account = user?.id ?? "";
  const [held, setHeld] = useState<{ account: string; entries: SocialPubRankingEntry[] } | null>(null);
  useEffect(() => {
    if (!account) return;
    const controller = new AbortController();
    authedFetch("/api/social/rankings", { cache: "no-store", signal: controller.signal }, { requiresIdentity: true })
      .then((response) => {
        if (response.ok) return response.json();
        discardBody(response);
        return null;
      })
      .then((body: unknown) => {
        const entries = socialPubRankingPayload(body);
        if (entries && !controller.signal.aborted) setHeld({ account, entries });
      })
      .catch(() => {});
    return () => controller.abort();
  }, [account]);
  return new Map(held?.account === account ? held.entries.map((entry) => [entry.venueId, entry.place]) : []);
}

function favouritesLine(topFive: readonly PassportVenue[]): string | null {
  if (!topFive.length) return null;
  if (topFive.length > 2) return `${topFive.length} pubs are in both your top fives.`;
  return `${topFive.map(nameOf).join(" and ")} ${topFive.length === 1 ? "is" : "are"} in both your top fives.`;
}

function meetHref(venueId: string): Route {
  return planPubReturnPath(`${PLAN_MANUAL_ENTRY_HREF}&via=pub`, {
    acceptedVenueId: venueId, cityId: cityIdFromVenueId(venueId) ?? "london",
  }) as Route;
}

/** Your pubs next to a mate's. Both people must follow each other, and a mate's order is never shown. */
export default function PubCompare({ handle, zoneIndex }: { handle: string; zoneIndex: ZonePintIndex | null }) {
  const viewer = useViewerHandle();
  const card = usePublicProfileCard(handle);
  const name = card?.displayName ?? `@${handle}`;
  const own = viewer === handle;
  const overlap = usePassportRead<PassportOverlapRead>("overlap", handle, Boolean(viewer) && !own);
  const mateBeen = usePassportRead<PassportBeenRead>("been", handle, overlap.status === "ready");
  const places = useOwnPlaces();

  if (own) {
    return (
      <EmptyState pageHeading title="This one's you" action={<Link<string> prefetch={false} href={myListPath("been")}>Open my list</Link>}>
        Open a mate&rsquo;s profile to put your pubs side by side.
      </EmptyState>
    );
  }
  if (overlap.status === "refused") {
    return (
      <EmptyState pageHeading title="Follow each other first" action={<Link<string> prefetch={false} href={profilePath(handle)}>Open the profile</Link>}>
        You can compare pubs once you both follow each other.
      </EmptyState>
    );
  }
  if (overlap.status === "unavailable") return <ReadUnavailable subject="your shared pubs" onRetry={overlap.retry} />;
  const body = overlap.body;
  if (!body) return <p role="status">Putting your lists side by side…</p>;
  if (!body.been) {
    return (
      <EmptyState pageHeading title="These lists are too long to compare" action={<Link<string> prefetch={false} href={profilePath(handle)}>Open the profile</Link>} />
    );
  }

  const byPlace = (a: PassportVenue, b: PassportVenue) =>
    (places.get(a.venueId) ?? Infinity) - (places.get(b.venueId) ?? Infinity) || a.venueName.localeCompare(b.venueName);
  const both = [...body.been.both].sort(byPlace);
  const numbered = both.some((venue) => places.has(venue.venueId));
  const pick = matesPick(body.been.onlyThem, mateBeen.body?.venues ?? []);
  const rest = body.been.onlyThem.filter((venue) => venue.venueId !== pick?.venueId);
  const meet = meetingPub(both, body.topFive, pick);
  const favourites = favouritesLine(body.topFive);

  return (
    <article className="pubCompare" aria-labelledby="pub-compare-title">
      <header className="pubCompareHead">
        {viewer ? <PairedFaces viewer={viewer} mate={handle} size="large" /> : null}
        <p className="pubCompareWho">You and {name}</p>
        <h1 id="pub-compare-title">{both.length ? `${both.length} in common.` : "Nothing in common yet."}</h1>
        {favourites ? <p>{favourites}</p> : null}
      </header>

      {both.length ? (
        <section aria-labelledby="pub-compare-both">
          <h2 id="pub-compare-both">You&rsquo;ve both been</h2>
          {numbered ? <p className="pubCompareNote">Numbers are your own list.</p> : null}
          <RowList label="Pubs you've both been to">
            {both.map((venue) => (
              <PubRow key={venue.venueId} venueId={venue.venueId} name={nameOf(venue)} place={numbered ? places.get(venue.venueId) ?? null : undefined} zoneIndex={zoneIndex} />
            ))}
          </RowList>
        </section>
      ) : null}

      {pick ? (
        <section aria-labelledby="pub-compare-pick">
          <h2 id="pub-compare-pick">Try {name}&rsquo;s pick</h2>
          <RowList label={`${name}'s pick`}>
            <PubRow venueId={pick.venueId} name={nameOf(pick)} line={`Had a pint here ${passportDayLabel(pick.lastDate)}`} zoneIndex={zoneIndex} />
          </RowList>
        </section>
      ) : null}

      {rest.length ? (
        <section aria-labelledby="pub-compare-theirs">
          <h2 id="pub-compare-theirs">Only {name}</h2>
          <RowList label={`Pubs only ${name} shares`}>
            {rest.map((venue) => <PubRow key={venue.venueId} venueId={venue.venueId} name={nameOf(venue)} zoneIndex={zoneIndex} />)}
          </RowList>
        </section>
      ) : null}

      {!both.length && !body.been.onlyThem.length ? (
        <p className="pubCompareNote">Pubs land here once {name} shares a pint they had.</p>
      ) : null}

      <p className="pubCompareNote">
        You see the pubs {name} shares. {name}&rsquo;s own ranking stays with them.{" "}
        <Link<string> prefetch={false} href={myListPath("been")}>Open my list</Link>
      </p>

      {meet && !isNationalBaseVenueId(meet.venueId) ? (
        <div className="pubCompareMeet">
          <Button asChild size="large" data-primary-action="">
            <Link<string> prefetch={false} href={meetHref(meet.venueId)}>Meet at {nameOf(meet)}</Link>
          </Button>
        </div>
      ) : null}
    </article>
  );
}
