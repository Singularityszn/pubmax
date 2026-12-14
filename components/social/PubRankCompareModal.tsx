"use client";

import { Plus } from "lucide-react";
import Link from "next/link";
import type { Route } from "next";

import SignInNavLink from "@/components/auth/SignInNavLink";
import { useViewerSession } from "@/components/auth/useViewerSession";
import { ICON_SIZE } from "@/lib/iconScale";
import { askToRankAPub, rememberSocialPubRankAfterSignIn } from "@/lib/socialPubRankings";

/** Opens the real ranking flow, or returns a guest to it after sign-in. */
export default function PubRankCompareModal({ canRank, canSignIn, unavailableReason, claimHandleHref }: {
  canRank: boolean;
  canSignIn: boolean;
  unavailableReason: string;
  claimHandleHref?: Route;
}) {
  const viewer = useViewerSession();
  const content = (
    <>
      <span className="socialRankCardDisc" aria-hidden="true"><Plus size={ICON_SIZE.large} /></span>
      <span className="socialRankCardText">
        <b>Log a pub visit</b>
        <small>{viewer.signedIn ? "Rank a favourite to start a night there" : "Sign in to rank it against your list"}</small>
      </span>
    </>
  );
  if (viewer.signedOut && canSignIn) {
    return (
      <SignInNavLink
        fallbackPath="/social"
        className="socialRankCard"
        onPress={rememberSocialPubRankAfterSignIn}
      >
        {content}
      </SignInNavLink>
    );
  }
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
      {content}
    </button>
  );
}
