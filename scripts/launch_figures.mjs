#!/usr/bin/env node
// Print the live launch figures, read-only, from the same readers the site uses.
//
//   npm run launch:figures
//
// The launch kit (docs/growth/LAUNCH_KIT_2026-11-17.md) quotes these figures in
// its press release, its Product Hunt copy and its posts. They are recomputed
// here, never typed from memory, and this prints every one with its pub, its
// source and the day the source was read.
//
// The rules are not in this file. `lib/cheapestHunt.ts` decides what may win
// "cheapest" and "dearest" (a listed or confirmed price with a named publisher
// and a read day, never an estimate). The home share card covers the wider
// map. The separate London list uses the narrower pricedPubCount cohort.
// This report only reads local data.
//
// Every figure is read from the committed packs (public/data), the same files
// the deployed build reads, so it needs no key. A price someone logs in the app
// is not one of them. The day matters as well as the commit: a confirmed price
// or listed price can age out under lib/priceTier.ts between two runs of the
// same commit. Run it on the day you quote.

import process from "node:process";

import { loadCheapestHunt, loadCityHuntPintsOrNull } from "../lib/cheapestHunt.server.ts";
import { huntSourceVerb } from "../lib/cheapestHunt.ts";
import { loadHomeCardFigures } from "../lib/homeCardFigures.server.ts";
import { pricedPubsSentence } from "../lib/pricedPubCount.ts";
import { loadPricedPubCount } from "../lib/pricedPubCount.server.ts";
import { getPricedVenues } from "../lib/venuePriceIndex.ts";

const SITE_ORIGIN = "https://pubmaxxing.com";

function formatDay(isoDay) {
  return new Date(`${isoDay}T12:00:00.000Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "Europe/London",
  });
}

const samePrice = (left, right) => Math.abs(left - right) < 0.005;

function describePint(pint, venuesById) {
  const drink = pint.drinkLabel;
  const address = venuesById.get(pint.venueId)?.address;
  return [
    `£${pint.priceGbp.toFixed(2)} at ${pint.pubName}, ${pint.placeName}.`,
    `Drink the source names: ${drink ?? "not named"}.${address ? ` Address in our list: ${address}.` : ""}`,
    `${huntSourceVerb(pint.standing)} ${pint.publisher.label} (${pint.publisher.url}), read ${formatDay(pint.observedOn)}.`,
    `Map: ${SITE_ORIGIN}${pint.mapHref}`,
  ].join("\n  ");
}

async function main() {
  const [hunt, card, priced, venues] = await Promise.all([
    loadCheapestHunt(),
    loadHomeCardFigures(),
    loadPricedPubCount(),
    getPricedVenues(),
  ]);
  if (!hunt.cities.length || !card || priced.status !== "ready") {
    console.error("A price source is unavailable. No launch figures were printed.");
    process.exitCode = 1;
    return;
  }

  const venuesById = new Map(venues.map((venue) => [venue.id, venue]));
  const lines = [`Launch figures, computed ${new Date().toISOString()}`, ""];
  lines.push(`Share card: ${card.londonPubs.toLocaleString("en-GB")} London pubs with a pint price, ${card.ukDrinkPrices.toLocaleString("en-GB")} UK drink prices, ${card.cities} cities.`, "");

  lines.push("Lowest eligible pint across the mapped cities:");
  lines.push(hunt.britain ? `  ${describePint(hunt.britain, venuesById)}` : "  No eligible pint.");
  if (hunt.britain) {
    const winner = hunt.britain;
    const pints = await loadCityHuntPintsOrNull(winner.cityId);
    if (!pints?.length) throw new Error("Cannot check the winning city's prices.");
    const tied = pints.filter((pint) => samePrice(pint.priceGbp, winner.priceGbp));
    lines.push(`  Pubs at £${winner.priceGbp.toFixed(2)} in ${winner.placeName}: ${tied.length}.`);
  }
  lines.push("");

  lines.push("City by city:");
  for (const row of hunt.cities) {
    if (row.pint) {
      lines.push(`  ${row.cityName}: ${describePint(row.pint, venuesById)}`);
    } else if (row.unnamedPricesHeld) {
      lines.push(`  ${row.cityName}: Pint prices on record, but no eligible named pint.`);
    } else {
      lines.push(`  ${row.cityName}: No eligible pint price on record.`);
    }
  }
  lines.push("");

  lines.push("London's dearest pint (a pub's cheapest pint, the dearest we hold):");
  lines.push(hunt.londonDearest ? `  ${describePint(hunt.londonDearest, venuesById)}` : "  None held.");
  lines.push("");

  lines.push(`London pub list (separate from map coverage): ${pricedPubsSentence(priced.count)}`);
  lines.push(`  Read status: ${priced.status}.`);

  console.log(lines.join("\n"));
}

await main();
