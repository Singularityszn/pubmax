// The words that point at the reader's own position. A light leaf: the browser
// tests every ask with it before it loads the place names.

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
