// CLASS: text normalisation.
// Cleaning text keeps what the person typed: a cap never leaves half a
// character, cleaning twice changes nothing, and a question mark, a full stop
// or the case of a letter does not change what a search means.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import { check } from "./support";

const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
const codePoints = (text: string) => [...text].length;

// Text as a phone keyboard sends it: letters, accents, emoji of one, two and
// seven code units, a flag, spaces, and the characters the cleaner removes.
const typedPiece = fc.constantFrom(
  "a", "B", "é", "ñ", " ", "  ", "-", "'", "&", "1", "<", ">", "\u0007", "\n",
  "\u{1F37A}", "\u{1F389}", "\u{1F1EC}\u{1F1E7}", "\u{1F468}\u200D\u{1F469}\u200D\u{1F467}", "e\u0301",
);
const typedText = fc.array(typedPiece, { maxLength: 140, size: "max" }).map((pieces) => pieces.join(""));

function expectCleanCap(out: string, cap: number): void {
  expect(LONE_SURROGATE.test(out)).toBe(false);
  expect(codePoints(out)).toBeLessThanOrEqual(cap);
  expect(out).not.toMatch(/[<>\u0000-\u001f\u007f]/);
}

describe("text normalisation: a cap keeps whole characters and punctuation keeps the meaning", () => {
  it("cleanText never cuts a character in half, and cleaning twice changes nothing", async () => {
    const { cleanText } = await import("@/lib/textClean");
    await check(fc.property(typedText, fc.integer({ min: 1, max: 120 }), (text, cap) => {
      const out = cleanText(text, cap);
      expectCleanCap(out, cap);
      expect(cleanText(out, cap).trim()).toBe(out.trim());
    }));
  });

  it("a drink measure label never holds half a character", async () => {
    const { cleanDrinkMeasureLabel, DRINK_MEASURE_LABEL_MAX } = await import("@/lib/drinkMeasure");
    await check(fc.property(typedText, (text) => {
      expectCleanCap(cleanDrinkMeasureLabel(text), DRINK_MEASURE_LABEL_MAX);
    }));
  });

  it("a drink name read off a board photo never holds half a character", async () => {
    const { parseBoardReadAnswer } = await import("@/lib/boardRead");
    await check(fc.property(typedText, fc.constantFrom("drink", "food"), (name, kind) => {
      const read = parseBoardReadAnswer({ rows: [{ name, kind, pricePence: 550, measure: "pint", category: "beer" }] });
      for (const row of [...read.proposals, ...read.keptOut]) expectCleanCap(row.name, 80);
    }));
  });

  it("a search means the same with a question mark, a full stop or capital letters", async () => {
    const { readMapSearchView } = await import("@/lib/mapSearchView");
    const word = fc.constantFrom(
      "cheapest", "pint", "pints", "guinness", "in", "near", "camden", "soho", "under", "£5", "the", "crown", "wine", "coffee", "lager", "pub",
    );
    const ending = fc.constantFrom("?", "!", ".", "??", " ?", "? ", "...");
    await check(fc.property(fc.array(word, { minLength: 1, maxLength: 6 }), ending, fc.boolean(), (words, end, shout) => {
      const plain = words.join(" ");
      const typed = (shout ? plain.toUpperCase() : plain) + end;
      expect(readMapSearchView(typed)).toEqual(readMapSearchView(plain));
    }));
  });
});
