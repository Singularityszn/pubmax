"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import type { CoffeePilotCafe } from "@/lib/coffeePilot";
import { coffeePintPairings } from "@/lib/coffeePintPairing";
import { formatPence } from "@/lib/formatGbp";
import { loadCoffeePintVenues } from "@/lib/loadCoffeePintVenues";
import type { SlimVenue } from "@/lib/venuesSlim";

type Read = { status: "loading" | "failed" } | { status: "ready"; venues: SlimVenue[]; incomplete: boolean };

type CoffeePintPairingsProps = {
  cafe: CoffeePilotCafe;
  /** The chosen coffee's listed price, or null when none is chosen. */
  coffeePence: number | null;
  budget: string;
  onBudgetChange: (budget: string) => void;
  onOpenPub: (id: string) => void;
};

export default function CoffeePintPairings({ cafe, coffeePence, budget, onBudgetChange, onOpenPub }: CoffeePintPairingsProps) {
  const [read, setRead] = useState<Read>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    loadCoffeePintVenues(cafe).then((result) => {
      if (active) setRead({ status: "ready", ...result });
    }, () => { if (active) setRead({ status: "failed" }); });
    return () => { active = false; };
  }, [attempt, cafe]);

  const validBudget = /^\d+(?:\.\d{1,2})?$/.test(budget) && Number(budget) > 0;
  const matches = coffeePence !== null && validBudget && read.status === "ready"
    ? coffeePintPairings(cafe, coffeePence, Math.round(Number(budget) * 100), read.venues) : [];

  return (
    <section className="coffeePair" aria-labelledby="coffee-pair-heading">
      <h3 id="coffee-pair-heading">Coffee, then a pint</h3>
      <label htmlFor="coffee-pair-budget">Budget for both drinks (£)</label>
      <input id="coffee-pair-budget" type="number" min="0.01" step="0.01" inputMode="decimal" value={budget} onChange={(event) => onBudgetChange(event.target.value)} />
      {!validBudget ? <p>Enter a budget for both drinks.</p> : null}
      {read.status === "loading" ? <p>Finding nearby pints...</p> : null}
      {read.status === "failed" ? <p>Could not load pint prices. <Button variant="secondary" type="button" onClick={() => { setRead({ status: "loading" }); setAttempt((value) => value + 1); }}>Try again</Button></p> : null}
      {read.status === "ready" && read.incomplete ? <p>Some pint prices could not be checked. <Button variant="secondary" type="button" onClick={() => { setRead({ status: "loading" }); setAttempt((value) => value + 1); }}>Try again</Button></p> : null}
      {read.status === "ready" && !read.incomplete && coffeePence !== null && validBudget && matches.length === 0 ? <p>No recorded named pints within 1 km fit this budget.</p> : null}
      {matches.length > 0 ? <>
        <p>Up to 1 km away, straight line. Prices cover the two drinks only.</p>
        <ul>{matches.map(({ venue, distanceMetres, totalPence, pintPence }) => <li key={venue.id}>
          <strong>{venue.name}</strong>
          <span>{venue.cheapestPint} pint {formatPence(pintPence)} · {Math.round(distanceMetres)} m away</span>
          <span>Both drinks {formatPence(totalPence)}</span>
          <Button variant="secondary" type="button" onClick={() => onOpenPub(venue.id)}>Open pub</Button>
        </li>)}</ul>
      </> : null}
    </section>
  );
}
