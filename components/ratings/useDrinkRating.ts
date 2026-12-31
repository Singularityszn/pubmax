"use client";

// ONE drink row, ONE rating state (PRD E3).
//
// A drink's rating is read once and written once, but it is SHOWN in two
// places that must never disagree: the community score on the price line, and
// the viewer's own vote inside the drink's detail. Two components each holding
// their own copy would let a vote that crosses the floor update the detail and
// leave the price line silent, so the state is lifted here and both surfaces
// read the same fields.
//
// `shownAverage` is the ONE predicate for "there is a community score to
// print": a score under MIN_VOTES_TO_SHOW is noise, and the price line stays
// blank rather than paint five stars nobody earned (captain, 4 Sept 2026).
//
// Identity is the app's self-asserted handle (localStorage `pubmax_handle`);
// with none stored, the first rating attempt asks for one inline.

import { useEffect, useRef, useState } from "react";

import { readProviderAccountRevision } from "@/lib/authProviderRevision";
import type { RatingSummary, RatingValue } from "@/lib/ratings";

import {
  fetchRatingSummary,
  postRating,
  rememberHandle,
  storedHandle,
} from "./ratingsClient";

export type DrinkRatingState = {
  /** The batched community summary, or null while it is unread. */
  summary: RatingSummary | null;
  /** The viewer's own vote in this session, or null. */
  myRating: RatingValue | null;
  acceptedRevision?: number;
  /** The community average, but only past the vote floor. Null otherwise. */
  shownAverage: number | null;
  handle: string;
  setHandle: (handle: string) => void;
  /** True once a rating attempt found no stored handle. */
  needsHandle: boolean;
  error: string | null;
  rate: (value: RatingValue) => void;
};

export function useDrinkRating(
  drinkRef: string,
  venueId?: string,
): DrinkRatingState {
  const [summary, setSummary] = useState<RatingSummary | null>(null);
  const [myRating, setMyRating] = useState<RatingValue | null>(null);
  const [handle, setHandle] = useState("");
  const [needsHandle, setNeedsHandle] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The last vote the server accepted in this session. A failed save puts the
  // shown vote back to this, so a vote that never landed never stays on screen.
  const [accepted, setAccepted] = useState<{ value: RatingValue; revision: number; ref: string } | null>(null);
  const savedRating = useRef<RatingValue | null>(null);

  useEffect(() => {
    let cancelled = false;
    void Promise.resolve().then(async () => {
      const nextHandle = storedHandle();
      const result = await fetchRatingSummary("drink", drinkRef);
      if (cancelled) return;
      setHandle(nextHandle);
      if (result) setSummary(result);
    });
    return () => {
      cancelled = true;
    };
  }, [drinkRef]);

  const rate = (value: RatingValue) => {
    void (async () => {
      const clean = handle.trim();
      if (!clean) {
        setNeedsHandle(true);
        setError("Choose a handle to rate.");
        return;
      }
      const revision = readProviderAccountRevision();
      setAccepted(null);
      setMyRating(value);
      setError(null);
      try {
        const fresh = await postRating({
          kind: "drink",
          ref: drinkRef,
          venueId,
          handle: clean,
          rating: value,
        });
        if (revision !== readProviderAccountRevision()) return;
        savedRating.current = value;
        setAccepted({ value, revision, ref: drinkRef });
        rememberHandle(clean);
        setNeedsHandle(false);
        setSummary(fresh);
      } catch (err) {
        // Roll the optimistic vote back, but only while it is still the one
        // shown: a newer tap that landed meanwhile is not this failure's to undo.
        setMyRating((current) => (current === value ? savedRating.current : current));
        setError(
          err instanceof Error ? err.message : "Couldn't save your rating. Try again.",
        );
      }
    })();
  };

  const shownAverage =
    summary && summary.shown && summary.average !== null ? summary.average : null;

  return {
    summary,
    myRating,
    acceptedRevision: accepted?.ref === drinkRef && accepted.value === myRating ? accepted.revision : undefined,
    shownAverage,
    handle,
    setHandle,
    needsHandle,
    error,
    rate,
  };
}
