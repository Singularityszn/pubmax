"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import { authedFetch } from "@/lib/authedFetch";
import { seatStillOpen } from "@/lib/boardGameSeat";
import { shareNightObject } from "@/lib/shareSheet";
import { PRODUCTION_SITE_ORIGIN } from "@/lib/siteUrlConfig.mjs";
import type { SocialCrewPageDTO, SocialCrewPublicPreviewDTO } from "@/lib/socialCrew";
import { crewPath, parsePublicCrewPreview } from "@/lib/socialCrewsUi";

type CheckedSeat = { preview: SocialCrewPublicPreviewDTO; until: number };

export default function BoardGameSeat({ crew }: { crew: SocialCrewPageDTO }) {
  const [seat, setSeat] = useState<CheckedSeat | null>(null);
  const [checking, setChecking] = useState(false);
  const [message, setMessage] = useState("");
  const path = crewPath(crew.crewId);

  async function check() {
    setChecking(true);
    setMessage("");
    try {
      const response = await authedFetch(`/api${path}/public`, { cache: "no-store" }, { requiresIdentity: true });
      const preview = response.ok ? parsePublicCrewPreview(await response.json()) : null;
      const now = Date.now();
      if (preview && seatStillOpen(crew, preview, now)) {
        setSeat({ preview, until: now + 60_000 });
        return;
      }
    } catch {
      setSeat(null);
    } finally {
      setChecking(false);
    }
    setMessage("Couldn’t confirm one spare seat. Check the guest list before you invite anyone.");
  }

  async function invite() {
    const now = Date.now();
    setSeat(null);
    if (!seat || now >= seat.until || !seatStillOpen(crew, seat.preview, now)) {
      setMessage("Check the seat again before sharing.");
      return;
    }
    const result = await shareNightObject({
      title: "One chair short",
      text: "One chair short for a board game. Fancy joining us? Check the table and request a place.",
      url: PRODUCTION_SITE_ORIGIN + path,
      surface: "crew",
    });
    if (result === "failed") setMessage("Couldn’t share the invite. Try again.");
  }

  return <>
    <p className="crews__muted">One chair short for a board game? Anyone with this public link can ask to join. You choose who gets the seat.</p>
    {seat ? (
      <Button type="button" variant="secondary" onClick={() => void invite()}>Share a board game invite</Button>
    ) : (
      <Button type="button" variant="secondary" disabled={checking} onClick={() => void check()}>
        {checking ? "Checking…" : "Check the spare seat"}
      </Button>
    )}
    {message ? <p role="status" className="crews__muted">{message}</p> : null}
  </>;
}
