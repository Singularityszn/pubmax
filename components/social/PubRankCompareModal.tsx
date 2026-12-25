"use client";

import { Plus } from "lucide-react";
import Link from "next/link";
import type { Route } from "next";

import { useViewerSession } from "@/components/auth/useViewerSession";
import { ICON_SIZE } from "@/lib/iconScale";
import { askToRankAPub } from "@/lib/socialPubRankings";

/** Opens the real ranking flow. */
export default function PubRankCompareModal({ canRank, unavailableReason, claimHandleHref }: {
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
