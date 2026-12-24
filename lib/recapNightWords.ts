// The words of one finished night, wherever they are held: this device, the
// account's draft, or its private Memory. Pure.

import { recapWords, type PendingPlanRecap } from "@/lib/planRecap";
import { cleanText } from "@/lib/textClean";

/** `captions` follow the route, one for each stop. */
export type NightWords = { title: string; captions: string[] };

/** The words as a Memory would store them. */
export function wordsOf(recap: Pick<PendingPlanRecap, "title" | "stops">): NightWords {
  return { title: cleanText(recap.title, 120), captions: recap.stops.map((stop) => cleanText(stop.caption, 500)) };
}

export function withWords(blank: PendingPlanRecap, words: NightWords): PendingPlanRecap {
  return {
    ...blank,
    title: words.title || blank.title,
    stops: blank.stops.map((stop, index) => ({ ...stop, caption: words.captions[index] ?? "" })),
  };
}

/** Two sets of words are the same when their keys are. A Memory that holds no stops yet has the empty key. */
export function wordsKey(words: NightWords | null): string {
  return words ? recapWords({ title: words.title, stops: words.captions.map((caption) => ({ caption })) as PendingPlanRecap["stops"] }) : "";
}

/** `device` words have no proven writer: someone else can have used this browser. */
export type WordSource = "device" | "account" | "plan";
export type WordChoice = { from: WordSource; words: NightWords };

/** Words that somebody typed and that `held` does not have. Equal words appear once, as the account's own. */
function typedWords(blank: PendingPlanRecap, account: NightWords | null, device: NightWords | null, held: string[]): WordChoice[] {
  const seen = new Set([wordsKey(wordsOf(blank)), ...held]);
  const found: WordChoice[] = [];
  for (const [from, words] of [["account", account], ["device", device]] as const) {
    if (!words || seen.has(wordsKey(words))) continue;
    seen.add(wordsKey(words));
    found.push({ from, words });
  }
  return found;
}

/** What a first save can hold. One choice needs no question. Words found only on the device always need one. */
export function firstWordChoices(blank: PendingPlanRecap, account: NightWords | null, device: NightWords | null): WordChoice[] {
  const typed = typedWords(blank, account, device, []);
  return typed.some((choice) => choice.from === "account") ? typed : [...typed, { from: "plan", words: wordsOf(blank) }];
}

/** What is not in the Memory. `memory` is null when the Memory has no pubs yet. */
export function wordsLeftOut(blank: PendingPlanRecap, memory: NightWords | null, account: NightWords | null, device: NightWords | null): WordChoice[] {
  const typed = typedWords(blank, account, device, memory ? [wordsKey(memory)] : []);
  return memory || typed.length ? typed : [{ from: "plan", words: wordsOf(blank) }];
}
