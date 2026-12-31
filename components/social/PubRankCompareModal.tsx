"use client";

import { Beer, Plus } from "lucide-react";
import Link from "next/link";
import type { Route } from "next";

import { useViewerSession } from "@/components/auth/useViewerSession";
import { ICON_SIZE } from "@/lib/iconScale";
import { askToRankAPub } from "@/lib/socialPubRankings";

/** Opens the real ranking flow. */
export default function PubRankCompareModal({ compact = false, canRank, unavailableReason, claimHandleHref }: {
  /** A labelled icon in the feed bar, rather than the card. */
  compact?: boolean;
  canRank: boolean;
  unavailableReason: string;
  claimHandleHref?: Route;
}) {
  const viewer = useViewerSession();
  if (viewer.unresolved || !canRank || !viewer.signedIn) {
    return (
      <div className="socialRankCard" aria-live="polite">
        <span className="socialRankCardDisc" aria-hidden="true"><Plus size={ICON_SIZE.large} /></span>
        <span className="socialRankCardText">
          <b>{viewer.unresolved ? "Checking your account…" : "Log a pub visit"}</b>
          <small>{claimHandleHref ? <Link<string> href={claimHandleHref}>{unavailableReason}</Link> : unavailableReason}</small>
        </span>
      </div>
    );
  }
  if (compact) return (
    <button type="button" className="socialBarButton socialBarButton--labelled" title="Log a pub visit" onClick={askToRankAPub}>
      <Beer size={ICON_SIZE.large} aria-hidden="true" />
      <span>Log visit</span>
    </button>
  );
  return (
    <button type="button" className="socialRankCard" onClick={askToRankAPub}>
      <span className="socialRankCardDisc" aria-hidden="true"><Plus size={ICON_SIZE.large} /></span>
      <span className="socialRankCardText">
        <b>Log a pub visit</b>
        <small>Rank a favourite for tonight</small>
      </span>
    </button>
  );
}
