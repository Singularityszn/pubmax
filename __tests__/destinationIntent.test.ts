// @vitest-environment jsdom

import { describe, expect, it } from "vitest";
import { destinationIntentFromSearch, destinationIntentSearch, parseDestinationIntent, readDestinationIntent, writeDestinationIntent, DESTINATION_INTENT_KEY } from "@/lib/destinationIntent";

const clapham = { kind: "area" as const, slug: "clapham", name: "Clapham", center: [-0.138, 51.461] as [number, number] };

describe("destination intent", () => {
  it("round trips a named destination without discarding the drink lens", () => {
    const search = destinationIntentSearch("?drink=coffee", clapham);
    expect(search).toBe("?drink=coffee&to=clapham");
    expect(destinationIntentFromSearch(search, () => clapham)).toEqual(clapham);
    expect(destinationIntentSearch(search, null)).toBe("?drink=coffee");
  });
  it("rejects unknown destinations and invalid coordinates", () => {
    expect(destinationIntentFromSearch("?to=unknown", () => clapham)).toBeNull();
    expect(parseDestinationIntent({ ...clapham, center: [Infinity, 51] })).toBeNull();
    expect(parseDestinationIntent({ ...clapham, center: [0, 91] })).toBeNull();
  });
  it("persists public places but never stores a GPS fix", () => {
    writeDestinationIntent(clapham, localStorage);
    expect(readDestinationIntent(localStorage)).toEqual(clapham);
    writeDestinationIntent({ kind: "near-me", name: "Near me", center: [-0.1, 51.5] }, localStorage);
    expect(localStorage.getItem(DESTINATION_INTENT_KEY)).toBeNull();
    expect(readDestinationIntent(localStorage)).toBeNull();
  });
  it("works with blocked storage", () => {
    expect(() => writeDestinationIntent(clapham, null)).not.toThrow();
    expect(readDestinationIntent(null)).toBeNull();
  });
});
