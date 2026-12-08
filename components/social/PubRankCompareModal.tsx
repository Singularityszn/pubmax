"use client";

import { Plus } from "lucide-react";

import SignInNavLink from "@/components/auth/SignInNavLink";
import { useViewerSession } from "@/components/auth/useViewerSession";
import { ICON_SIZE } from "@/lib/iconScale";
import { askToRankAPub } from "@/lib/socialPubRankings";

/** Opens the real ranking flow, or returns a guest to it after sign-in. */
export default function PubRankCompareModal() {
  const viewer = useViewerSession();
  const content = (
    <>
      <span className="socialRankCardDisc" aria-hidden="true"><Plus size={ICON_SIZE.large} /></span>
      <span className="socialRankCardText">
        <b>Rank a pub</b>
        <small>{viewer.signedIn ? "Compare it against your list" : "Sign in to compare it with your list"}</small>
      </span>
    </>
  );
  if (viewer.signedOut) {
    return (
      <SignInNavLink
        fallbackPath="/social"
        className="socialRankCard"
        onPress={() => {
          try {
            window.sessionStorage.setItem("pubmax:social-rank-after-sign-in", "1");
          } catch {}
        }}
      >
        {content}
      </SignInNavLink>
    );
  }
  return (
    <button type="button" className="socialRankCard" onClick={askToRankAPub} disabled={!viewer.signedIn} aria-busy={viewer.unresolved}>
      {viewer.unresolved ? <span className="socialRankCardText"><b>Checking your account…</b></span> : content}
    </button>
  );
}
