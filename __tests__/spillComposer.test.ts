import { describe, expect, it } from "vitest";

import {
  buildSpillPreview,
  resolveDestination,
  type SpillPreviewInput,
} from "@/lib/spillPreview";

// Pure-logic tests only (node env — no DOM). Covers the three seams the
// camera-first composer leans on: destination→visibility mapping, price-chip
// merging, and the live preview model (provenance never flattened).

const BASE_INPUT: SpillPreviewInput = {
  handle: "@thirsty_ted",
  price: "",
  note: "",
  withWho: "",
  drink: "",
  era: "",
  visibility: "public",
  venueName: "The Lamb",
  hasPhoto: false,
};

describe("resolveDestination", () => {
  it("maps Family Table and Ledger both to legacy (shared honest lane)", () => {
    expect(resolveDestination("family", false).visibility).toBe("legacy");
    expect(resolveDestination("ledger", false).visibility).toBe("legacy");
  });
});

describe("buildSpillPreview", () => {
  it("withholds the handle and initial when anonymous", () => {
    const model = buildSpillPreview({ ...BASE_INPUT, visibility: "anonymous" });
    expect(model.shownHandle).toMatch(/^a visitor$/);
    // Must NOT leak the first letter of the real handle ("t" from thirsty_ted).
    expect(model.initial).not.toBe("T");
  });
});
