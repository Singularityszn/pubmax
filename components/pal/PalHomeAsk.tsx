"use client";

import Link from "next/link";
import { useState } from "react";

import { palUsualLines } from "@/lib/palNightAsk";
import type { PubPalMemory } from "@/lib/pubPal";
import { PalNightChoices, PalNightField, PalSendButton, sendPalAsk } from "./PalNightAsk";

/** The Pal's own page asks for the night first. The memory controls stay lower on the page. */
export default function PalHomeAsk({ palName, memories }: { palName: string; memories: readonly PubPalMemory[] }) {
  // The page's own list, so a memory corrected or deleted below changes here at once.
  const lines = palUsualLines(memories);
  const [ask, setAsk] = useState("");
  return (
    <section className="palHomeAsk" aria-label={`Ask ${palName} for a plan`}>
      <h2>What&apos;s the plan?</h2>
      <PalNightField ask={ask} onAsk={setAsk} onSend={() => sendPalAsk(ask)} action={<PalSendButton ask={ask} />} />
      <PalNightChoices ask={ask} onAsk={setAsk} usual={lines.length > 0 ? { status: "ready", lines } : undefined} />
      <p className="palHomeAskDoors">
        {lines.length > 0 ? <a href="#pal-memory-title">Change what {palName} remembers</a> : null}
        <Link prefetch={false} href="/plan">Pick the pubs yourself</Link>
      </p>
    </section>
  );
}
