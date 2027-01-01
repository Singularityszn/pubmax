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
    setMessage("Couldn’t confirm the spare seat. Check who’s coming first.");
  }

  async function invite() {
    const now = Date.now();
    setSeat(null);
    if (!seat || now >= seat.until || !seatStillOpen(crew, seat.preview, now)) {
      setMessage("Check the seat again, then share.");
      return;
    }
    const result = await shareNightObject({
      title: "One spare seat",
      text: "We need one more for a board game. Ask to join.",
      url: PRODUCTION_SITE_ORIGIN + path,
      surface: "crew",
    });
    if (result === "failed") setMessage("Couldn’t share the invite. Try again.");
  }

  return <>
    <p className="crews__muted">One spare seat for a board game. Anyone with the public link can ask to join. You choose who.</p>
    {seat ? (
      <Button type="button" variant="secondary" onClick={() => void invite()}>Share invite</Button>
    ) : (
      <Button type="button" variant="secondary" disabled={checking} onClick={() => void check()}>
        {checking ? "Checking…" : "Check the seat"}
      </Button>
    )}
    {message ? <p role="status" className="crews__muted">{message}</p> : null}
  </>;
}
