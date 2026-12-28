"use client";

import { useLayoutEffect } from "react";
import Link from "next/link";

import { Button } from "@/components/ui/button";

import ReceiptShareStep from "@/components/pintdrop/ReceiptShareStep";
import type { DropMsg } from "@/components/map/usePintDrops";
import { haptic } from "@/lib/nativeHaptics";
import { readProviderAccountRevision, readProviderAccountSignal } from "@/lib/authProviderRevision";

const RECEIPT_STAMP_DELAY_MS = 420;
// Both message surfaces can show the same completed submission.
const announcedSaves = new WeakSet<NonNullable<DropMsg["saved"]>>();

// The line a Pint Drop answers with, wherever the venue sheet shows it: the
// words, the next-step links and, for a saved public drop,
// the receipt to share.
export default function PintDropMessage({
  msg,
  block = false,
}: {
  msg: DropMsg;
  /** On its own line under the Log button, as the Pints tab shows it. */
  block?: boolean;
}) {
  const saved = msg.ok ? msg.saved : undefined;
  const hasReceipt = Boolean(msg.receipt);
  useLayoutEffect(() => {
    if (!saved || announcedSaves.has(saved)) return;
    if (msg.accountRevision !== undefined && msg.accountRevision !== readProviderAccountRevision()) return;
    const accountSignal = readProviderAccountSignal();
    const announce = () => {
      if (accountSignal.aborted || announcedSaves.has(saved)) return;
      announcedSaves.add(saved);
      haptic("contribution-kept");
    };
    if (!hasReceipt) {
      announce();
      return;
    }

    // Keep this aligned with the stub's print duration and Stamp delay.
    const timer = window.setTimeout(announce, RECEIPT_STAMP_DELAY_MS);
    const cancel = () => window.clearTimeout(timer);
    accountSignal.addEventListener("abort", cancel, { once: true });
    return () => {
      cancel();
      accountSignal.removeEventListener("abort", cancel);
    };
  }, [saved, hasReceipt, msg.accountRevision]);

  return (
    <>
      <span
        role={msg.ok ? "status" : "alert"}
        className={`composerMsg ${msg.ok ? "ok" : "error"}`}
        style={block ? { display: "block", marginTop: "8px" } : undefined}
      >
        {msg.text}
        {msg.pointsEarned ? (
          <strong> +{msg.pointsEarned} {msg.pointsEarned === 1 ? "point" : "points"}</strong>
        ) : null}
        {msg.retry ? (
          <span className="composerMsgLinks">
            <Button type="button" variant="secondary" onClick={() => { void msg.retry?.send(); }}>Retry</Button>
          </span>
        ) : null}
        {msg.links && msg.links.length > 0 ? (
          <span className="composerMsgLinks">
            {msg.links.map((link) => (
              <Link<string> key={link.href} href={link.href} className="composerMsgLink">
                {link.label}
              </Link>
            ))}
          </span>
        ) : null}
      </span>
      {saved && msg.receipt ? <ReceiptShareStep key={msg.receipt.dropId} share={msg.receipt} venueId={saved.publicVenueId} revision={msg.accountRevision} /> : null}
    </>
  );
}
