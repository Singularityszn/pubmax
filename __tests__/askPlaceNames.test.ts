
import { describe, expect, it, vi } from "vitest";

import { matchVenueNameWithinQuery } from "@/lib/ask/venueResolution";

vi.mock("node:fs", async (importOriginal) => ({
  ...await importOriginal<typeof import("node:fs")>(),
  writeFileSync: vi.fn(),
}));

describe("shared Ask place vocabulary", () => {
  it.each([
    ["The Elephant and Castle", "Find pubs near Elephant & Castle"],
    ["The Hill", "Find pubs near Harrow on the Hill"],
    ["The Bridge", "Find pubs near London Bridge"],
  ])("does not select %s from a place name", (name, query) => {
    expect(matchVenueNameWithinQuery([{ id: "same-word-pub", name, area: "Soho" }], query)).toBeNull();
  });
});
