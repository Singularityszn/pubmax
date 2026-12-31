// Pal links must still work when the form is off. VenueActionCard chooses
// the dialog and handles sign-in, so parsing stays independent of the switch.

import type { Route } from "next";
import { parseCityId } from "@/lib/cities";
import { parseTableRequestPartySize } from "@/lib/tableRequestPartySize";

const NUMBER_WORDS = [
  "zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine",
  "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen",
  "seventeen", "eighteen", "nineteen", "twenty",
];

const COUNT_TOKEN = `(?:\\d+(?:[.:]\\d+)?|${NUMBER_WORDS.join("|")}|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand)`;
const COUNT_EXPRESSION = `${COUNT_TOKEN}(?:(?:\\s*[-–\\u2014/]\\s*|\\s+(?:(?:to|or|and)\\s+)?)${COUNT_TOKEN})*`;

/**
 * Pal needs a table question and one unambiguous, supported crew size.
 * Guessing could prefill the live form with the wrong number of people.
 */
export function tableRequestPartySizeInText(text: string): number | null {
  if (!/\b(?:table|book(?:ing)?|reserv(?:e|ation))\b/i.test(text)) return null;
  const sizes = new Set<number | null>();
  // A number followed by a time tail ("for 20:00", "for 8 pm") is a time,
  // never a crew.
  for (const match of text.matchAll(new RegExp(
    `\\b(?:for|party of|group of)\\s+(${COUNT_EXPRESSION})\\b|\\b(${COUNT_EXPRESSION})\\s+(?:of us|people|friends|mates)\\b`,
    "gi",
  ))) {
    const tail = text.slice(match.index + match[0].length);
    if (/^\s*(?::|\.\s*\d|[ap]\.?m\b|o['’]clock\b)/i.test(tail)) continue;
    if (/^\s*(?:[+–—/\-]|(?:to|or)\b)/i.test(tail)) {
      sizes.add(null);
      continue;
    }
    const raw = (match[1] ?? match[2]!).toLowerCase();
    if (/[.:]/.test(raw)) continue;
    const number = /^\d/.test(raw) ? Number(raw) : NUMBER_WORDS.indexOf(raw);
    sizes.add(parseTableRequestPartySize(number));
  }
  return sizes.size === 1 ? [...sizes][0]! : null;
}

/**
 * Read `?sel=<venueId>&table=<n>` once, for the sheet of the venue it names.
 * The answer carries the search string with `table` removed, so the caller can
 * update the address. An invalid size or a non-pub gives a null `partySize`
 * so the sheet can remove `table` without opening a dialog. A different
 * selection returns null so the link survives until its own sheet reads it.
 */
export function consumeTableRequestIntent(
  search: string,
  venueId: string,
  isPub: boolean,
): { partySize: number | null; search: string } | null {
  const params = new URLSearchParams(search);
  if (!params.has("table") || params.get("sel") !== venueId) return null;
  const raw = params.get("table") ?? "";
  const partySize = isPub && /^\d+$/.test(raw) ? parseTableRequestPartySize(raw) : null;
  params.delete("table");
  return { partySize, search: params.toString() };
}

export function safeTableRequestReturnTo(raw: string | null | undefined): Route | null {
  const address = /^(\/map(?:\/([a-z]+))?)\?([^#\\]*)$/.exec(raw ?? "");
  if (!address || (address[2] && !parseCityId(address[2]))) return null;
  const params = new URLSearchParams(address[3]);
  const venueId = params.get("sel");
  if (!venueId || !/^[\w:-]{1,200}$/.test(venueId)) return null;
  if ([...params.keys()].length !== 2 || !params.has("table")) return null;
  const intent = consumeTableRequestIntent(params.toString(), venueId, true);
  return intent?.partySize ? (`${address[1]}?${params.toString()}` as Route) : null;
}
