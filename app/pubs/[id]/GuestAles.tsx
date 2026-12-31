import "server-only";

import { formatObservedDate } from "@/lib/dataFreshnessFormat";
import { formatGbp } from "@/lib/formatGbp";
import { observationOrderOf } from "@/lib/priceObservationDate";
import { isValidObservedOn } from "@/lib/priceHistory";
import { isListedMenuRow, isValidUkPriceBundleRow, type UkPriceBundleRow } from "@/lib/ukPriceBundle";

import type { MenuLine } from "./DrinkPricesSection";
import LinkedDetails from "./LinkedDetails";

type Measure = { label: string; anchors: string[] };

// Compare the full name, including the beer after the brewery. Preserve
// word boundaries except for the two printed forms of Woodforde's 4.4% ale.
function beerName(name: string) {
  const words = name.normalize().toLowerCase().replace(/['’]/g, "").replace(/[\s\p{Dash_Punctuation}]+/gu, " ").trim();
  return words === "woodfordes tinsel toes" ? "woodfordes tinseltoes" : words;
}

function servingKey(name: string, size: string | null) {
  const measure = size?.trim().toLowerCase();
  return JSON.stringify([beerName(name), measure === "half" ? "half pint" : measure]);
}

function readingTime(line: MenuLine) {
  return observationOrderOf(line.pintListDate ?? line.observedAt);
}

// Only the pub's own dated menu can unlock its rotating taps. Reconcile the
// displayed lines after assigning anchors, without changing comparison prices.
export function splitGuestAles(prices: readonly UkPriceBundleRow[], menu: MenuLine[]) {
  const first = prices.find(row => row.guestAleVenueId && isValidUkPriceBundleRow(row));
  if (!first || !isValidObservedOn(first.observedAt) ||
      !prices.some(row => row.venueId === first.venueId && row.publisher === first.publisher &&
        row.sourceUrl === first.sourceUrl && row.observedAt === first.observedAt && isListedMenuRow(row))) {
    return { rows: menu, guests: null };
  }
  const { observedAt } = first;
  const guestTime = Date.parse(observedAt);
  const listed = new Map<string, MenuLine[]>();
  for (const line of menu) {
    if (line.category !== "beer" || line.terms || (line.venueId && line.venueId !== first.venueId)) continue;
    const key = servingKey(line.name, line.pintListDate !== undefined ? "pint" : line.serving);
    listed.set(key, [...(listed.get(key) ?? []), line]);
  }
  const replaced = new Set<MenuLine>();
  const aliases = new Map<MenuLine, string[]>();
  const seen = new Set<string>();
  const ales = new Map<string, { strength: string; measures: Measure[] }>();
  for (const row of prices) {
    if (row.guestAleVenueId !== first.venueId || row.sourceUrl !== first.sourceUrl || row.observedAt !== observedAt ||
        !isValidUkPriceBundleRow(row) || !row.drinkLabel || !row.servingSize || !row.abv) continue;
    const name = row.drinkLabel;
    const price = formatGbp(row.priceGbp);
    const key = servingKey(name, row.servingSize);
    if (seen.has(key)) continue;
    seen.add(key);
    const matches = listed.get(key) ?? [];
    const latest = matches.sort((a, b) => readingTime(b) - readingTime(a))[0];
    const keep = latest && (latest.price === price || readingTime(latest) >= guestTime) ? latest : null;
    const anchors: string[] = [];
    for (const line of matches) {
      if (line === keep) continue;
      replaced.add(line);
      if (line.id) anchors.push(line.id);
    }
    if (keep) {
      if (anchors.length) aliases.set(keep, anchors);
      continue;
    }
    const ale = ales.get(name) ?? { strength: row.abv.toFixed(1) + "%", measures: new Array<Measure>() };
    ale.measures.push({ label: `${row.servingSize}\u00a0${price}`, anchors });
    ales.set(name, ale);
  }
  const rows = menu.filter(line => !replaced.has(line)).map(line =>
    aliases.has(line) ? { ...line, aliases: aliases.get(line) } : line);
  if (!ales.size) return { rows, guests: null };
  const guests = (
    <LinkedDetails className="pubPage__drinkGroup" summary={`Guest ales (${ales.size})`}>
      <p className="pubPage__note">
        Listed on <time dateTime={observedAt}>{formatObservedDate(new Date(observedAt))}</time>.
        {" "}The taps change. Ask what’s pouring.
      </p>
      <ul className="pubPage__pints">
        {Array.from(ales, ([name, { strength, measures }]) => (
          <li key={name}>
            <div>
              <span>{name} · {strength}</span>
              <p>{measures.map(({ label, anchors }, index) => (
                <span key={label} id={anchors[0]}>{index ? " · " : ""}{anchors.slice(1).map(id => <span key={id} id={id} />)}{label}</span>
              ))}</p>
            </div>
          </li>
        ))}
      </ul>
    </LinkedDetails>
  );
  return { rows, guests };
}
