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
export default function PubRankCompareModal({
  friendsLaunchEnabled = true,
}: {
  friendsLaunchEnabled?: boolean;
}) {
  const { signedIn, signedOut } = useViewerSession();
  const [dialogOpen, setDialogOpen] = useState(false);
  const dialogRef = useRef<HTMLElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const canRank = friendsLaunchEnabled && signedIn && !signedOut;
  const socialUnavailable = signedIn && !friendsLaunchEnabled;

  function open() {
    if (canRank) {
      askToRankAPub();
      return;
    }
    openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setDialogOpen(true);
  }

  const close = useCallback(() => setDialogOpen(false), []);
  useDismissOnEscape(dialogOpen, close, dialogRef);
  useFocusTrap(dialogOpen, dialogRef, "strict-modal");

  useEffect(() => {
    if (!dialogOpen) openerRef.current?.focus({ preventScroll: true });
  }, [dialogOpen]);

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

      {dialogOpen ? (
        createPortal(
          <div className="socialRankInviteScrim" onMouseDown={(event) => {
            if (event.target === event.currentTarget) close();
          }}>
            <section ref={dialogRef} className="socialRankInvite" role="dialog" aria-modal="true" aria-labelledby="social-rank-invite-title">
              <button type="button" className="socialRankInvite__close" aria-label="Close" onClick={close}>
                <X size={19} aria-hidden="true" />
              </button>
              {socialUnavailable ? (
                <>
                  <h2 id="social-rank-invite-title">Pub rankings are not open yet</h2>
                  <p>Social ranking is closed right now. You can still browse listed London pub prices on the map.</p>
                  <Link href="/map" prefetch={false} className="socialRankInvite__action">Explore London pubs on the map</Link>
                </>
              ) : (
                <>
                  <h2 id="social-rank-invite-title">Your pub list, in your order</h2>
                  <p>Sign in to compare a London pub with your list and save where it lands.</p>
                  <Link<string> href={SIGN_IN_HREF} prefetch={false} className="socialRankInvite__action">Sign in to save your ranking</Link>
                </>
              )}
            </section>
          </div>,
          document.body,
        )
      ) : null}
    </>
  );
}
