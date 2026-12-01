"use client";

// Everything Tonight's three answer cards need, composed from what the page
// already holds (components/tonight/TonightAnswerCards.tsx). One hook, so the
// page passes its reads in and gets the cards' props back.

import { useMemo } from "react";

import type {
  TonightAnswerListing,
  TonightLastTrainView,
  TonightRegularNightsView,
} from "@/components/tonight/TonightAnswerCards";
import {
  useDrinkerRegularNights,
  useLastTrainSummary,
  useRegularNights,
  useTonightNearbyVenues,
  useTonightPintEvidence,
} from "@/components/tonight/useTonightAnswerReads";
import type { PicksStateKind } from "@/lib/picksState";
import { regularNightsForWeekday, regularNightsWeekday } from "@/lib/regularNights";
import type { TonightNear } from "@/lib/tonight";
import {
  tonightCheapestAnswer,
  tonightOnTonightListing,
  type TonightCheapestAnswer,
} from "@/lib/tonightAnswers";
import type { TonightCheapPint } from "@/lib/tonightCheapPints";
import { tonightRowLinks } from "@/lib/tonightOutListings";
import type { WhatsOnRow } from "@/lib/whatsOn";
import { laneTimeLabel } from "@/lib/whatsOnBadges";

type Coord = { lat: number; lng: number };
type TonightSelectableVenueIds = Parameters<typeof tonightRowLinks>[1];

function listingView(
  row: WhatsOnRow | null,
  selectable: TonightSelectableVenueIds,
  cachedRows: ReadonlySet<WhatsOnRow> | undefined,
): TonightAnswerListing | null {
  if (!row) return null;
  const links = tonightRowLinks(row, selectable);
  return {
    title: row.title,
    placeName: row.placeName,
    when: laneTimeLabel(row),
    sourceLabel: links.sourceLabel,
    href: links.primary?.href ?? null,
    external: links.primary?.external ?? false,
    cached: cachedRows?.has(row) ?? false,
  };
}

export function useTonightAnswers(input: {
  origin: Coord | null;
  tonightNear: TonightNear | null;
  /** The ordered primary listing rows the list below paints. */
  listingRows: readonly WhatsOnRow[];
  listingsStateKind: PicksStateKind;
  cachedRows?: ReadonlySet<WhatsOnRow>;
  selectableVenueIds: TonightSelectableVenueIds;
  cheapPints: readonly TonightCheapPint[] | undefined;
  /** The server render's instant while its answer is on screen. */
  renderedAt: number | undefined;
}): {
  cheapest: TonightCheapestAnswer | null;
  walkNotice: string | null;
  listing: TonightAnswerListing | null;
  regular: TonightRegularNightsView | null;
  lastTrain: TonightLastTrainView;
} {
  const { origin, tonightNear, listingRows, listingsStateKind, cachedRows, selectableVenueIds, cheapPints, renderedAt } = input;
  const patch =
    !origin && tonightNear?.patchLabel ? { label: tonightNear.patchLabel, near: tonightNear.near } : null;
  const nearby = useTonightNearbyVenues(origin ?? patch?.near ?? null);
  const cheapest = tonightCheapestAnswer({ origin, patch, nearby: nearby.rows, cityRows: cheapPints ?? [] });
  const walkNotice = origin && cheapest?.basis !== "walk" ? {
    pending: "Checking pint prices within a 10-minute walk.",
    unavailable: "Couldn’t check nearby pint prices.",
    ready: "No listed pint within a 10-minute walk of you.",
  }[nearby.status] : null;
  const detail = useTonightPintEvidence(cheapest && cheapest.basis !== "city" ? cheapest.venueId : null, nearby.priceDatasetDigest, cheapest && cheapest.basis !== "city" ? cheapest.priceGbp : null);
  const cheapestWithEvidence = cheapest && cheapest.basis !== "city"
    ? detail ? { ...cheapest, ...detail, evidenceUnavailable: false } : cheapest
    : cheapest;

  const row = useMemo(() => tonightOnTonightListing(listingRows), [listingRows]);
  const listing = useMemo(() => listingView(row, selectableVenueIds, cachedRows), [row, selectableVenueIds, cachedRows]);

  // Regular nights stand in only when the read holds no confirmed listing,
  // and never while a read is still running: they are not tonight's listing.
  const wantRegular = !row && listingsStateKind !== "refreshing";
  const regularRead = useRegularNights(wantRegular);
  const near = tonightNear?.near ?? null;
  const regularWeekday = useMemo(() => {
    if (!wantRegular || regularRead.status !== "ready") return null;
    // eslint-disable-next-line react-hooks/purity -- deliberate clock read
    return regularNightsWeekday(new Date(renderedAt ?? Date.now()));
  }, [wantRegular, regularRead.status, renderedAt]);
  // Drinker rows ride in a list of their own beside the sourced nights.
  const drinkerNights = useDrinkerRegularNights(regularWeekday);
  const regular = useMemo<TonightRegularNightsView | null>(() => {
    if (!wantRegular) return null;
    if (regularRead.status === "failed") return { status: "failed" };
    if (regularRead.status !== "ready" || regularWeekday === null) return { status: "loading" };
    return {
      status: "ready",
      answer: regularNightsForWeekday(regularRead.nights, regularWeekday, near, drinkerNights),
    };
  }, [wantRegular, regularRead, regularWeekday, near, drinkerNights]);

  const lastTrain = useLastTrainSummary(origin);
  return { cheapest: cheapestWithEvidence, walkNotice, listing, regular, lastTrain };
}
