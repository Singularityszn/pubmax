"use client";

import type { Route } from "next";
import Link from "next/link";
import { useState } from "react";

import { trackStreetRoundAction, useStreetRoundAnalytics } from "@/components/drinks/useStreetRoundAnalytics";
import { Button } from "@/components/ui/button";
import { formatPence } from "@/lib/formatGbp";
import { shareLinkOrCopy, type PintShareOutcome } from "@/lib/pintShareAction";
import { PRODUCTION_SITE_ORIGIN } from "@/lib/siteUrlConfig.mjs";
import type { StreetRound } from "@/lib/streetRound.server";
import { streetRoundCopy } from "@/lib/streetRoundCopy";
import { venueDirectionsUrl } from "@/lib/venueJourney";
import "./streetRound.css";

const comparisonUrl = "/plan#compare-pubs" satisfies Route;

export default function StreetRoundComparison({ round, path }: { round: StreetRound; path: Route }) {
  const roundRef = useStreetRoundAnalytics();
  const [picked, setPicked] = useState<string | null>(null);
  const [status, setStatus] = useState<PintShareOutcome | "sharing" | null>(null);
  const { title, totals, difference, period } = streetRoundCopy(round);
  const pick = round.venues.find((pub) => pub.id === picked);
  const invitation = pick ? `I’d pick ${pick.name}. What do you reckon?` : "Which pub works for everyone?";
  const text = `${invitation}\n${title}. ${totals} Prices listed ${period}.`;
  const busy = status === "sharing";

  async function share() {
    trackStreetRoundAction("requested");
    setStatus("sharing");
    const outcome = await shareLinkOrCopy(
      { path, title, text, surface: "guide" },
      { origin: PRODUCTION_SITE_ORIGIN, track: () => {} },
    );
    trackStreetRoundAction(outcome === "shared" ? "native_returned" : outcome);
    setStatus(outcome);
  }

  return (
    <section ref={roundRef} id="street-round" className="streetRound" aria-labelledby="street-round-title">
      <h2 id="street-round-title">{title}</h2>
      <p>{difference} Prices listed {period}.</p>
      <div className="streetRoundPubs">
        {round.venues.map((pub) => {
          const selected = pub.id === picked;
          const directions = venueDirectionsUrl({ lat: pub.latitude, lng: pub.longitude }, null, { mode: "walking" });
          return (
            <div className="streetRoundPub" key={pub.id}>
              <div className="streetRoundBill">
                <Link prefetch={false} href={`/pubs/${pub.id}`} onClick={() => trackStreetRoundAction("pub")}>{pub.name}</Link>
                <strong>{formatPence(pub.totalPence)}</strong>
              </div>
              <p>{round.quantity} × {formatPence(pub.pricePence)} a pint</p>
              <div className="streetRoundActions">
                <Button type="button" variant={selected ? "inverse" : "secondary"}
                  aria-label={`Pick ${pub.name}`} aria-pressed={selected} disabled={busy}
                  onClick={() => {
                    if (!selected) trackStreetRoundAction("pick");
                    setPicked(selected ? null : pub.id);
                    setStatus(null);
                  }}>
                  {selected ? "My pick" : "Pick"}
                </Button>
                <a href={directions} target="_blank" rel="noopener noreferrer" onClick={() => trackStreetRoundAction("directions")}
                  aria-label={`Directions to ${pub.name}`}>Directions</a>
              </div>
            </div>
          );
        })}
      </div>
      <div className="streetRoundActions">
        <Button type="button" variant="secondary" disabled={busy} onClick={share}>
          {pick ? "Share my pick" : "Share both pubs"}
        </Button>
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- A soft transition drops the fragment that opens the comparison. */}
        <a href={comparisonUrl} onClick={() => trackStreetRoundAction("compare")}>Compare your own round</a>
      </div>
      <div role="status">
        {status === "copied" && "Copied the prices and link. Paste them into the group chat."}
        {status === "failed" && <>
          <p>Copy this message to share it.</p>
          <p className="streetRoundMessage">{text} {PRODUCTION_SITE_ORIGIN}{path}</p>
        </>}
      </div>
    </section>
  );
}
