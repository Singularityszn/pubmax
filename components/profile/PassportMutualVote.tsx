"use client";

import { useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { comparisonVoteOptions } from "@/components/plan/comparisonVoteOptions";
import { Button } from "@/components/ui/button";
import { PLAN_SHORTLIST_MAX } from "@/lib/planShortlist";
import type { PassportVenue } from "@/lib/profilePassport";
import type { Venue } from "@/lib/venues";
import "./passportMutualVote.css";

function canChoose(pub: PassportVenue) {
  return /^venue-[a-z0-9-]{1,80}$/.test(pub.venueId) && !!pub.venueName?.trim();
}

function nameOf(pub: PassportVenue) {
  return pub.venueName?.trim().toLowerCase();
}

function VoteChoice({ venue, duplicate, picked, disabled, toggle }: {
  venue: PassportVenue; duplicate: boolean; picked: boolean; disabled: boolean; toggle: () => void;
}) {
  const [address, setAddress] = useState<string | null>();
  useEffect(() => {
    if (!duplicate || !canChoose(venue)) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => { controller.abort(); setAddress(null); }, 8_000);
    void fetch(`/api/venue/${encodeURIComponent(venue.venueId)}`, {
      signal: controller.signal, credentials: "omit", referrerPolicy: "no-referrer",
    }).then(async response => {
      const { venue: detail }: { venue?: Venue } = await response.json();
      if (controller.signal.aborted) return;
      const same = response.ok && detail?.id === venue.venueId && detail.name.trim().toLowerCase() === nameOf(venue);
      setAddress(same ? detail.address?.trim() || null : null);
    }).catch(() => {
      if (!controller.signal.aborted) setAddress(null);
    }).finally(() => window.clearTimeout(timer));
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [duplicate, venue]);

  const available = canChoose(venue);
  return <label className="passportVoteChoice">
    <input type="checkbox" checked={picked} disabled={disabled || !available || (duplicate && !address)} onChange={toggle} />
    <span>{venue.venueName || "Unnamed pub"}{!available && " (unavailable)"}
      {available && duplicate && <small>{address === undefined ? "Checking address…" : address || "Address unavailable"}</small>}
    </span>
  </label>;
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
          const { venueId } = venue;
          const picked = selected.includes(venueId);
          return <li key={venueId}>
            <VoteChoice venue={venue} picked={picked} disabled={checking || (!picked && selected.length === PLAN_SHORTLIST_MAX)}
              duplicate={venues.some(other => other.venueId !== venueId && nameOf(other) === nameOf(venue))}
              toggle={() => {
                setMessage("");
                setSelected(picked ? selected.filter((id) => id !== venueId) : [...selected, venueId]);
              }} />
          </li>;
        })}
      </ul>
      <p className="passportQuiet" role="status">{checking ? "Checking pubs…" : message || `${selected.length} selected`}</p>
      <Button type="button" disabled={checking || selected.length < 2} onClick={() => void preview()}>Preview vote</Button>
    </>}
  </>;
}
