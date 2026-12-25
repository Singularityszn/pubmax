// The row shape is written down ONCE (lib/whatsOnRowShape.mjs) and read by the
// app spine (lib/whatsOn.ts), scripts/validate-data.mjs and
// scripts/refresh_whats_on.mjs. It used to be three hand-kept copies, and they
// drifted: a date-only row was valid to the app and a hard failure to the
// validator, which would have broken the refresh workflow's validate step, the
// local scheduler and the pre-push gate the first time one shipped.

import { describe, expect, it } from "vitest";

import { isValidWhatsOnRow, whatsOnRowProblems } from "@/lib/whatsOnRowShape.mjs";
import { isValidWhatsOnRow as spineIsValidWhatsOnRow } from "@/lib/whatsOn";

const NOW = Date.parse("2026-08-16T10:00:00.000Z");

function base(overrides: Record<string, unknown> = {}) {
  return {
    id: "events-cm-1",
    placeName: "Camberwell",
    kind: "event",
    title: "Sunday roast club",
    source: { label: "common", url: "https://www.common-social.com/post/abc" },
    observedAt: "2026-08-16T09:00:00.000Z",
    confidence: "listed",
    ...overrides,
  };
}

describe("what a What's-On row must look like", () => {
  it("accepts a date-only row, the shape a listing with no published clock time takes", () => {
    const row = base({
      startsDate: "2026-08-16",
      timeEvidence: "Date listed, start time not published",
    });
    expect(whatsOnRowProblems(row, NOW)).toEqual([]);
    expect(isValidWhatsOnRow(row, NOW)).toBe(true);
    // The gate the validator, the refresh script and the app all read is ONE
    // function, so the spine cannot answer differently from the validator.
    expect(spineIsValidWhatsOnRow(row, NOW)).toBe(true);
  });
});
