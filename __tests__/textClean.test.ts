import { describe, expect, it } from "vitest";

import { cleanHttpUrl, cleanText } from "@/lib/textClean";

describe("cleanText", () => {
  it("strips angle brackets used for inline HTML", () => {
    expect(cleanText("<script>alert(1)</script>", 200)).toBe("scriptalert(1)/script");
  });
});

// Battle-test defect D03. The cap used to be `.slice(0, cap)`, which counts
// UTF-16 code units, so any astral character straddling the boundary was cut in
// half and left a lone surrogate. That is not valid UTF-8, so Postgres refused
// the write and `POST /api/plans` answered 503 for a legitimate 40-character
// name. Every case below is a name a person can actually type.
describe("cleanText \u2014 cap boundary", () => {
  const BEER = "\u{1F37A}";
  const UK_FLAG = "\u{1F1EC}\u{1F1E7}";

  /** What Postgres counts for `char_length(...)`, and what a lone surrogate breaks. */
  function codePoints(value: string): number {
    return [...value].length;
  }

  function hasLoneSurrogate(value: string): boolean {
    // TextEncoder replaces an unpaired surrogate with U+FFFD, so a value that
    // does not survive the round trip is one a UTF-8 column will refuse.
    return new TextDecoder().decode(new TextEncoder().encode(value)) !== value;
  }

  it("caps by code point, the unit the database counts", () => {
    // 40 flags are 40 graphemes but 80 code points. A grapheme cap would send
    // all 80 to a `char_length(name) between 1 and 40` column and 500 again.
    const out = cleanText(UK_FLAG.repeat(40), 40);
    expect(codePoints(out)).toBe(40);
    expect(out).toBe(UK_FLAG.repeat(20));
  });

  it("emits no lone surrogate at any cap across an all-emoji name", () => {
    const name = BEER.repeat(30);
    for (let cap = 1; cap <= 60; cap += 1) {
      const out = cleanText(name, cap);
      expect(hasLoneSurrogate(out)).toBe(false);
      expect(codePoints(out)).toBeLessThanOrEqual(cap);
    }
  });
});

describe("cleanHttpUrl", () => {
  it("rejects javascript: and data: schemes", () => {
    expect(cleanHttpUrl("javascript:alert(1)", 200)).toBeUndefined();
    expect(cleanHttpUrl("data:text/html,hello", 200)).toBeUndefined();
  });
});
