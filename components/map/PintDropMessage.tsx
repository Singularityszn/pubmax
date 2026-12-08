"use client";

import { useLayoutEffect } from "react";
import Link from "next/link";

import { Button } from "@/components/ui/button";

import ReceiptShareStep from "@/components/pintdrop/ReceiptShareStep";
import type { DropMsg } from "@/components/map/usePintDrops";
import { haptic } from "@/lib/nativeHaptics";

const RECEIPT_STAMP_DELAY_MS = 420;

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
  useLayoutEffect(() => {
    if (!msg.ok || (!msg.receipt && !msg.links?.some((link) => link.href === "/social"))) return;
    if (!msg.receipt) {
      haptic("contribution-kept");
      return;
    }

    // Keep this aligned with the stub's print duration and Stamp delay.
    const timer = window.setTimeout(() => haptic("contribution-kept"), RECEIPT_STAMP_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [msg.ok, msg.links, msg.receipt]);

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
          <Button type="button" variant="secondary" onClick={() => { void msg.retry?.send(); }}>Retry</Button>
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
      {msg.ok && msg.receipt ? <ReceiptShareStep key={msg.receipt.dropId} share={msg.receipt} /> : null}
    </>
  );
}
