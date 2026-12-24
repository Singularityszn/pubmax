"use client";

import { ArrowLeftRight } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import MapVenueArtwork from "@/components/mobile/MapVenueArtwork";
import { useVisibleVenuePhoto } from "@/components/media/useVisibleVenuePhoto";
import { Button } from "@/components/ui/button";
import EmptyState from "@/components/ui/empty-state";
import { errorMessageFrom } from "@/lib/apiErrorMessage";
import { AuthActionJsonParseError, AuthActionSessionError, authedActionJson } from "@/lib/authedFetch";
import { ICON_SIZE } from "@/lib/iconScale";
import { myListPath } from "@/lib/myListTabs";
import {
  socialPubPairMove,
  socialPubPairs,
  socialPubRankingPayload,
  socialPubRankingSaveAnswer,
  type SocialPubPair,
  type SocialPubRankingEntry,
} from "@/lib/socialPubRankings";

const NOT_SAVED = "That pick did not save. Try again.";

type Saved = { entries: SocialPubRankingEntry[] } | { rejected: string } | "check";

async function readList(): Promise<SocialPubRankingEntry[] | null> {
  try {
    const { response, body } = await authedActionJson<unknown>("/api/social/rankings", { cache: "no-store", credentials: "same-origin" }, { requiresIdentity: true });
    return response.ok ? socialPubRankingPayload(body) : null;
  } catch {
    return null;
  }
}

async function savePick(entries: readonly SocialPubRankingEntry[], pair: SocialPubPair): Promise<Saved> {
  try {
    const { response, body } = await authedActionJson<unknown>("/api/social/rankings", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(socialPubPairMove(entries, pair)),
    }, { requiresIdentity: true });
    const saved = response.ok ? socialPubRankingPayload(body) : null;
    if (saved) return { entries: saved };
    const answer = socialPubRankingSaveAnswer(response.status, body);
    return answer === "rejected" || answer === "refused" ? { rejected: errorMessageFrom(body, NOT_SAVED) } : "check";
  } catch (error) {
    if (error instanceof AuthActionSessionError) return { rejected: error.message };
    return error instanceof AuthActionJsonParseError && socialPubRankingSaveAnswer(error.status, null) === "rejected"
      ? { rejected: NOT_SAVED } : "check";
  }
}

const nameOf = (entry: SocialPubRankingEntry) => entry.venueName ?? "A pub you ranked";

function placeOf(entries: readonly SocialPubRankingEntry[], venueId: string): number {
  return entries.find((entry) => entry.venueId === venueId)?.place ?? Infinity;
}

function PairCard({ entry, disabled, onPick }: { entry: SocialPubRankingEntry; disabled: boolean; onPick: () => void }) {
  const slot = useRef<HTMLSpanElement>(null);
  const photo = useVisibleVenuePhoto(slot, entry.venueId);
  return (
    <button type="button" className="rankTwoCard" aria-disabled={disabled} onClick={onPick}>
      <span ref={slot} className="rankTwoPhoto" aria-hidden="true">
        <MapVenueArtwork name={nameOf(entry)} imageUrl={photo} sizes="(min-width: 640px) 320px, 50vw" />
      </span>
      <span className="rankTwoPlace">#{entry.place}</span>
      <strong>{nameOf(entry)}</strong>
    </button>
  );
}

/** Two pubs you ranked next to each other. The one you pick goes above the other. */
export default function RankTwoPubs({ entries, onSaved, onLost }: {
  entries: SocialPubRankingEntry[];
  onSaved: (entries: SocialPubRankingEntry[]) => void;
  /** The list could not be read after a save with no answer, so nothing here can be trusted. */
  onLost: () => void;
}) {
  const [turn, setTurn] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const working = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const pairs = socialPubPairs(entries);
  const pair = pairs[turn % Math.max(pairs.length, 1)];
  if (!pair) {
    return (
      <EmptyState title="Rank two pubs first" action={<Link<string> prefetch={false} href={myListPath("been")}>Back to my list</Link>}>
        Pick between them here once two sit side by side on your list.
      </EmptyState>
    );
  }

  async function pick(winner: SocialPubRankingEntry) {
    if (!pair || working.current) return;
    const loser = winner === pair.higher ? pair.lower : pair.higher;
    if (winner === pair.higher) {
      setNotice(`${nameOf(winner)} stays at #${winner.place}.`);
      setTurn(turn + 1);
      return;
    }
    working.current = true;
    setBusy(true);
    setNotice("");
    const saved = await savePick(entries, pair);
    const list = saved === "check" ? await readList() : "entries" in saved ? saved.entries : null;
    working.current = false;
    if (!mounted.current) return;
    setBusy(false);
    if (saved !== "check" && "rejected" in saved) return setNotice(saved.rejected);
    if (!list) return onLost();
    onSaved(list);
    const place = placeOf(list, winner.venueId);
    if (place < placeOf(list, loser.venueId)) {
      setNotice(`${nameOf(winner)} is now #${place}.`);
      setTurn(turn + 1);
    } else {
      const same = list.every((entry) => placeOf(entries, entry.venueId) === entry.place);
      setNotice(same ? NOT_SAVED : "Your list changed. Pick again.");
    }
  }

  return (
    <section className="rankTwo" aria-labelledby="rank-two-title">
      <h2 id="rank-two-title">Which would you go back to?</h2>
      <p>Pick one to move it up your list.</p>
      <div className="rankTwoPair" aria-busy={busy}>
        <PairCard key={pair.higher.venueId} entry={pair.higher} disabled={busy} onPick={() => void pick(pair.higher)} />
        <span className="rankTwoOr" aria-hidden="true">or</span>
        <PairCard key={pair.lower.venueId} entry={pair.lower} disabled={busy} onPick={() => void pick(pair.lower)} />
      </div>
      <p className="rankTwoNotice" role="status">{busy ? "Saving your pick…" : notice}</p>
      <div className="rankTwoActions">
        {pairs.length > 1 ? (
          <Button type="button" variant="secondary" disabled={busy} onClick={() => { setNotice(""); setTurn(turn + 1); }}>
            <ArrowLeftRight size={ICON_SIZE.inline} aria-hidden="true" />Show another pair
          </Button>
        ) : null}
        <Button asChild variant="ghost"><Link<string> prefetch={false} href={myListPath("been")}>Back to my list</Link></Button>
      </div>
    </section>
  );
}
