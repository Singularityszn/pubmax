// @vitest-environment jsdom

import { describe, expect, it } from "vitest";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { useDestinationIntent } from "@/components/map/useDestinationIntent";
import { destinationIntentFromSearch, destinationIntentSearch, parseDestinationIntent, readDestinationIntent, writeDestinationIntent, DESTINATION_LEGACY_AREA_KEY, DESTINATION_INTENT_KEY } from "@/lib/destinationIntent";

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
    localStorage.setItem(DESTINATION_LEGACY_AREA_KEY, "old map choice");
    writeDestinationIntent(clapham, localStorage);
    expect(readDestinationIntent(localStorage)).toEqual(clapham);
    writeDestinationIntent({ kind: "near-me", name: "Near me", center: [-0.1, 51.5] }, localStorage);
    expect(localStorage.getItem(DESTINATION_INTENT_KEY)).toBeNull();
    expect(localStorage.getItem(DESTINATION_LEGACY_AREA_KEY)).toBeNull();
    expect(readDestinationIntent(localStorage)).toBeNull();
  });
  it("works with blocked storage", () => {
    expect(() => writeDestinationIntent(clapham, null)).not.toThrow();
    expect(readDestinationIntent(null)).toBeNull();
  });
});

it("clears a destination on account change", async () => {
  const { clearDeviceAccountArtifacts } = await import("@/lib/deviceAccountIdentity");
  writeDestinationIntent(clapham, localStorage);
  clearDeviceAccountArtifacts(localStorage, sessionStorage);
  expect(readDestinationIntent(localStorage)).toBeNull();
});

it("keeps another city's destination off the map but available to other routes", () => {
  writeDestinationIntent(clapham, localStorage);
  window.history.replaceState(null, "", "/map/manchester");
  let current: ReturnType<typeof useDestinationIntent> = null;
  function Reader() { current = useDestinationIntent(); return null; }
  const root = createRoot(document.createElement("div"));
  act(() => root.render(createElement(Reader)));
  expect(current).toBeNull();
  act(() => root.render(null));
  window.history.replaceState(null, "", "/vibes");
  act(() => root.render(createElement(Reader)));
  expect(current).toEqual(clapham);
  act(() => root.unmount());
  window.history.replaceState(null, "", "/");
  writeDestinationIntent(null, localStorage);
});
