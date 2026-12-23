// The words that point at the reader's own position. A light leaf: the browser
// tests every ask with it before it loads the place names.

import type { AskCard } from "@/lib/ask/types";

const READER = String.raw`(?:me|us|here|my location|(?:my|this) area|where (?:i am|i'm|we are|we're))`;
const PUB_NOUN = String.raw`(?:pubs?|pints?|bars?|boozers?|beers?|beer gardens?|places?|spots?|ones?)`;

const NEAR_READER_RE = new RegExp(
  [
    String.raw`\b(?:near|nearer|nearest|nearby|close|closer|closest|next|local)\s+(?:to\s+)?${READER}\b`,
    String.raw`\b(?:around|round|by)\s+${READER}\b`,
    String.raw`\b(?:nearest|closest)\s+(?:[a-z'-]+\s+){0,2}${PUB_NOUN}\b(?!\s+(?:to|from)\s+(?!${READER}\b))`,
    String.raw`\b(?:nearby|close by)\b`,
    String.raw`\bin (?:my|this) area\b`,
    String.raw`\b(?:in|within) walking distance\b(?!\s+(?:of|from|to)\b)`,
    String.raw`\bwalking distance\s+(?:of|from)\s+${READER}\b`,
  ].join("|"),
  "i",
);

/**
 * The ask without the words that point at the reader, or null when none do.
 * What is left may still name a place, and that place wins.
 */
export function withoutNearReader(text: string): string | null {
  const plain = text.replace(/[\u2018\u2019]/g, "'");
  return NEAR_READER_RE.test(plain) ? plain.replace(NEAR_READER_RE, " ") : null;
}

/** The ask is for somewhere to drink, not for the weather or one pub's facts. */
const WANTS_PUBS_RE = /\b(?:pubs?|bars?|boozers?|pints?|beers?|guinness|lagers?|ales?|ciders?|drinks?|drinking|crawl|somewhere|anywhere|places?|spots?|where can (?:i|we)|where(?:'s| is) good|what(?:'s| is) good)\b/i;

export function wantsPubs(text: string): boolean {
  return WANTS_PUBS_RE.test(text);
}

const FILLER_RE = /\b(?:what about|how about|and|or|ok|okay|actually|instead|the|any|ones?|just|please|now|right|show|find)\b|[^\p{L}\p{N}]+/giu;

/** "near me" sent alone asks the earlier question again, from where the reader is. */
export function askAgainNearReader(query: string, prior: string | null | undefined): string | null {
  const rest = withoutNearReader(query);
  if (rest === null || wantsPubs(query) || rest.replace(FILLER_RE, "") !== "") return null;
  const subject = (prior ?? "").replace(/\s*\b(?:in|near|nearby|around|at|by|close to)\b[\s\S]*?(?=\s+(?:under|below|with|for|that|serving|showing)\b|$)/i, "").trim();
  return wantsPubs(subject) ? `${subject} near me` : "pubs near me";
}

/** Cards fit to keep in a chat: walking times to several pubs would give the reader's position away. */
export function withoutReaderDistance(cards: readonly AskCard[]): AskCard[] {
  return cards.map((card) => ({
    ...card,
    note: card.note.split(" · ").filter((part) => !/^\d+ min walk$/.test(part)).join(" · "),
  }));
}
