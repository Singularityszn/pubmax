"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import type { Route } from "next";
import { Plus, X } from "lucide-react";
import { createPortal } from "react-dom";

import { useViewerSession } from "@/components/auth/useViewerSession";
import PubRankingPanel from "@/components/social/PubRankingPanel";
import { askToRankAPub } from "@/lib/socialPubRankings";
import { useDismissOnEscape } from "@/lib/useDismissOnEscape";
import { useFocusTrap } from "@/lib/useFocusTrap";

const SIGN_IN_HREF = "/login?mode=signin&from=%2Fsocial" as Route;

/** Opens the existing account-backed head-to-head ranking flow. */
export default function PubRankCompareModal() {
  const { signedIn, signedOut } = useViewerSession();
  const [signInOpen, setSignInOpen] = useState(false);
  const dialogRef = useRef<HTMLElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const canRank = signedIn && !signedOut;

  function open() {
    if (canRank) {
      askToRankAPub();
      return;
    }
    openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setSignInOpen(true);
  }

  const close = useCallback(() => setSignInOpen(false), []);
  useDismissOnEscape(signInOpen, close, dialogRef);
  useFocusTrap(signInOpen, dialogRef, "strict-modal");

  useEffect(() => {
    if (!signInOpen) openerRef.current?.focus({ preventScroll: true });
  }, [signInOpen]);

  return (
    <>
      <button type="button" className="socialRankHero" onClick={open}>
        <span className="socialRankHero__icon" aria-hidden="true"><Plus size={22} /></span>
        <span className="socialRankHero__copy">
          <strong>Log a pub visit</strong>
          <small>Rank it against your list, add the pint price</small>
        </span>
      </button>

      {canRank ? (
        <div className="socialRankPanelSource" aria-hidden="true" inert>
          <PubRankingPanel />
        </div>
      ) : null}

      {signInOpen ? (
        createPortal(
          <div className="socialRankInviteScrim" onMouseDown={(event) => {
            if (event.target === event.currentTarget) close();
          }}>
            <section ref={dialogRef} className="socialRankInvite" role="dialog" aria-modal="true" aria-labelledby="social-rank-invite-title">
              <button type="button" className="socialRankInvite__close" aria-label="Close" onClick={close}>
                <X size={19} aria-hidden="true" />
              </button>
              <h2 id="social-rank-invite-title">Your pub list, in your order</h2>
              <p>Sign in to compare a London pub with your list and save where it lands.</p>
              <Link<string> href={SIGN_IN_HREF} prefetch={false} className="socialRankInvite__action">Sign in to save your ranking</Link>
            </section>
          </div>,
          document.body,
        )
      ) : null}
    </>
  );
}
