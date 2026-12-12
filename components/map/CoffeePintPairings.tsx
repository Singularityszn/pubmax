"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { coffeePilotDrinkLabel, type CoffeePilotCafe, type CoffeePilotDrink } from "@/lib/coffeePilot";
import { coffeePintPairings } from "@/lib/coffeePintPairing";
import { formatPence } from "@/lib/formatGbp";
import { browseSelectionUrl } from "@/lib/mapSelectionHistory";
import { loadCoffeePintVenues } from "@/lib/loadCoffeePintVenues";
import type { SlimVenue } from "@/lib/venuesSlim";

type Read = { status: "loading" | "failed" } | { status: "ready"; venues: SlimVenue[]; incomplete: boolean };

export default function CoffeePintPairings({ cafe }: { cafe: CoffeePilotCafe }) {
  const [drink, setDrink] = useState<CoffeePilotDrink | "">(cafe.prices[0]?.drink ?? "");
  const [budget, setBudget] = useState("10.00");
  const [read, setRead] = useState<Read>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const storageKey = `coffee-pint:${cafe.id}`;

  useEffect(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(storageKey) || "null");
      if (saved && cafe.prices.some((price) => price.drink === saved.drink) && typeof saved.budget === "string") {
        queueMicrotask(() => { setDrink(saved.drink); setBudget(saved.budget); });
      }
    } catch { /* Storage may be unavailable. */ }
  }, [cafe.prices, storageKey]);

  useEffect(() => {
    let active = true;
    loadCoffeePintVenues(cafe).then((result) => {
      if (active) setRead({ status: "ready", ...result });
    }, () => { if (active) setRead({ status: "failed" }); });
    return () => { active = false; };
  }, [attempt, cafe]);

  const selected = cafe.prices.find((price) => price.drink === drink);
  const validBudget = /^\d+(?:\.\d{1,2})?$/.test(budget) && Number(budget) > 0;
  const matches = selected && validBudget && read.status === "ready"
    ? coffeePintPairings(cafe, Math.round(selected.priceGbp * 100), Math.round(Number(budget) * 100), read.venues) : [];

  function saveChoice(nextDrink: CoffeePilotDrink | "", nextBudget: string) {
    try { sessionStorage.setItem(storageKey, JSON.stringify({ drink: nextDrink, budget: nextBudget })); } catch { /* Continue without storage. */ }
  }

  function openPub(id: string) {
    saveChoice(drink, budget);
    const params = new URLSearchParams(window.location.search);
    params.set("drink", "coffee");
    params.set("pairedPint", id);
    const { pathname, hash } = window.location;
    window.history.pushState(null, "", browseSelectionUrl(pathname, params.toString(), id, hash));
  }

  return (
    <section className="coffeePair" aria-labelledby="coffee-pair-heading">
      <h3 id="coffee-pair-heading">Coffee, then a pint</h3>
      <label htmlFor="coffee-pair-drink">Choose your coffee</label>
      <select id="coffee-pair-drink" value={drink} onChange={(event) => { const value = event.target.value as CoffeePilotDrink; setDrink(value); saveChoice(value, budget); }}>
        {cafe.prices.map((price) => <option key={price.drink} value={price.drink}>{coffeePilotDrinkLabel(price.drink)} - {formatPence(Math.round(price.priceGbp * 100))}</option>)}
      </select>
      <label htmlFor="coffee-pair-budget">Budget for both drinks (£)</label>
      <input id="coffee-pair-budget" type="number" min="0.01" step="0.01" inputMode="decimal" value={budget} onChange={(event) => { const value = event.target.value; setBudget(value); saveChoice(drink, value); }} />
      {!validBudget ? <p>Enter a budget for both drinks.</p> : null}
      {read.status === "loading" ? <p>Finding nearby pints...</p> : null}
      {read.status === "failed" ? <p>Could not load pint prices. <Button variant="secondary" type="button" onClick={() => { setRead({ status: "loading" }); setAttempt((value) => value + 1); }}>Try again</Button></p> : null}
      {read.status === "ready" && read.incomplete ? <p>Some pint prices could not be checked. <Button variant="secondary" type="button" onClick={() => { setRead({ status: "loading" }); setAttempt((value) => value + 1); }}>Try again</Button></p> : null}
      {read.status === "ready" && !read.incomplete && validBudget && matches.length === 0 ? <p>No recorded named pints within 1 km fit this budget.</p> : null}
      {matches.length > 0 ? <>
        <p>Up to 1 km away, straight line. Prices cover the two drinks only.</p>
        <ul>{matches.map(({ venue, distanceMetres, totalPence, pintPence }) => <li key={venue.id}>
          <strong>{venue.name}</strong>
          <span>{venue.cheapestPint} pint {formatPence(pintPence)} · {Math.round(distanceMetres)} m away</span>
          <span>Both drinks {formatPence(totalPence)}</span>
          <Button variant="secondary" type="button" onClick={() => openPub(venue.id)}>Open pub</Button>
        </li>)}</ul>
      </> : null}
    </section>
  );
}
