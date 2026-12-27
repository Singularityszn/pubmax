// THE ACCOUNT-VISIBILITY VOCABULARY, and the two places it is mirrored.
//
// `lib/accountVisibility.ts` is a pure leaf, so this suite needs no DOM, no
// request and no store. It holds three things: the closed word set, the parse
// (whose two failure directions are the whole point), and the copy bar, because
// a privacy setting that explains itself vaguely is a privacy setting nobody
// can act on.

import { describe, expect, it } from "vitest";

import {
  accountIsPrivate,
  parseAccountVisibility,
} from "@/lib/accountVisibility";

describe("parseAccountVisibility", () => {

  // A row written before migration 0154 carries no such column at all, and
  // nobody could have chosen private yet, so public STATES what those rows are.
  it("reads an ABSENT value as the public default", () => {
    expect(parseAccountVisibility(undefined)).toBe("public");
    expect(parseAccountVisibility(null)).toBe("public");
    expect(parseAccountVisibility("")).toBe("public");
    expect(parseAccountVisibility("   ")).toBe("public");
  });

  // The opposite direction, and the reason the two cases are separate: a word
  // we cannot read was written by something that is not this app, and it is not
  // a licence to publish somebody's bio.
  it("fails CLOSED on a value it does not recognise", () => {
    for (const junk of ["PUBLIC", "Private", "friends", "secret", 1, {}, [], true]) {
      expect(parseAccountVisibility(junk)).toBe("private");
    }
  });

  it("answers one question through accountIsPrivate", () => {
    expect(accountIsPrivate("private")).toBe(true);
    expect(accountIsPrivate("public")).toBe(false);
    expect(accountIsPrivate(undefined)).toBe(false);
    expect(accountIsPrivate("nonsense")).toBe(true);
  });
});
