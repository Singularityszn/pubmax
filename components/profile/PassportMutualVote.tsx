"use client";

import { useRouter } from "next/navigation";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { comparisonVoteOptions } from "@/components/plan/comparisonVoteOptions";
import { Button } from "@/components/ui/button";
import { PLAN_SHORTLIST_MAX } from "@/lib/planShortlist";
import type { PassportVenue } from "@/lib/profilePassport";
import "./passportMutualVote.css";

function canChoose(pub: PassportVenue) {
  return /^venue-[a-z0-9-]{1,80}$/.test(pub.venueId) && !!pub.venueName?.trim();
}

export default function PassportMutualVote({ venues, children }: { venues: readonly PassportVenue[]; children: ReactNode }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [message, setMessage] = useState("");
  const [checking, setChecking] = useState(false);
  const check = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => check.current?.abort(), []);

  function toggle() {
    check.current?.abort();
    setChecking(false);
    setSelected([]);
    setMessage("");
    setOpen(!open);
  }

  async function preview() {
    if (checking || selected.length < 2 || selected.length > PLAN_SHORTLIST_MAX) return;
    const picks = venues.filter((pub) => selected.includes(pub.venueId));
    const comparison = picks.map((pub) => pub.venueId).join(",");
    const controller = new AbortController();
    check.current = controller;
    const timer = window.setTimeout(() => {
      if (controller.signal.aborted) return;
      controller.abort();
      setChecking(false);
      setMessage("Checking these pubs took too long. Try again.");
    }, 8_000);
    setChecking(true);
    setMessage("");
    try {
      const pubs = await comparisonVoteOptions(comparison, controller.signal);
      if (controller.signal.aborted) return;
      const missing = picks.find((pick) => !pubs.some((pub) => pub.venueId === pick.venueId));
      if (missing) {
        setMessage(`${missing.venueName} isn’t available for this vote. Choose another pub.`);
        return;
      }
      if (pubs.length !== picks.length || picks.some((pick, i) => pubs[i]?.venueId !== pick.venueId ||
        pubs[i]?.venueName?.trim().toLowerCase() !== pick.venueName.trim().toLowerCase())) {
        setMessage("These listings have changed. Check the pubs on the map before choosing again.");
        return;
      }
      router.push(`/plan?shortlist=1&comparison=${encodeURIComponent(comparison)}`);
    } catch {
      if (!controller.signal.aborted) setMessage("Could not check these pubs. Try again.");
    } finally {
      window.clearTimeout(timer);
      if (!controller.signal.aborted) setChecking(false);
    }
  }

  if (venues.filter(canChoose).length < 2) return children;

  return <>
    <Button type="button" variant="secondary" aria-expanded={open} onClick={toggle}>
      {open ? "Back to pub links" : "Choose together"}
    </Button>
    {!open ? children : <>
      <p className="passportQuiet">Pick two or three pubs. You decide when to share the vote.</p>
      <ul className="passportList">
        {venues.map((venue) => {
          const { venueId, venueName } = venue;
          const picked = selected.includes(venueId);
          const available = canChoose(venue);
          return <li key={venueId}>
            <label className="passportVoteChoice">
              <input type="checkbox" checked={picked} disabled={checking || !available || (!picked && selected.length === PLAN_SHORTLIST_MAX)}
                onChange={() => {
                  setMessage("");
                  setSelected(picked ? selected.filter((id) => id !== venueId) : [...selected, venueId]);
                }} />
              {venueName || "Unnamed pub"}{!available && " (unavailable)"}
            </label>
          </li>;
        })}
      </ul>
      <p className="passportQuiet" role="status">{checking ? "Checking pubs…" : message || `${selected.length} selected`}</p>
      <Button type="button" disabled={checking || selected.length < 2} onClick={() => void preview()}>Preview vote</Button>
    </>}
  </>;
}
