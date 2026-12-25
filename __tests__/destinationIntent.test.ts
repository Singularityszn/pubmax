// @vitest-environment jsdom

import { describe, expect, it } from "vitest";
import { readDestinationIntent, writeDestinationIntent, DESTINATION_LEGACY_AREA_KEY, DESTINATION_INTENT_KEY } from "@/lib/destinationIntent";

const clapham = { kind: "area" as const, slug: "clapham", name: "Clapham", center: [-0.138, 51.461] as [number, number] };

describe("destination intent", () => {
  it("persists public places but never stores a GPS fix", () => {
    localStorage.setItem(DESTINATION_LEGACY_AREA_KEY, "old map choice");
    writeDestinationIntent(clapham, localStorage);
    expect(readDestinationIntent(localStorage)).toEqual(clapham);
    writeDestinationIntent({ kind: "near-me", name: "Near me", center: [-0.1, 51.5] }, localStorage);
    expect(localStorage.getItem(DESTINATION_INTENT_KEY)).toBeNull();
    expect(localStorage.getItem(DESTINATION_LEGACY_AREA_KEY)).toBeNull();
    expect(readDestinationIntent(localStorage)).toBeNull();
  });
});

it("clears a destination on account change", async () => {
  const { clearDeviceAccountArtifacts } = await import("@/lib/deviceAccountIdentity");
  writeDestinationIntent(clapham, localStorage);
  clearDeviceAccountArtifacts(localStorage, sessionStorage);
  expect(readDestinationIntent(localStorage)).toBeNull();
});
