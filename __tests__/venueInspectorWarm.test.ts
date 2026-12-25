// @vitest-environment jsdom

// Desktop opens the full inspector on a single tap. Plain phone maps open a
// price preview first and can prepare the inspector when a pin is pressed.

import { afterEach, expect, it, vi } from "vitest";

const inspectorLoads = vi.hoisted(() => ({ count: 0, price: 0 }));
vi.mock("@/components/map/VenueInspector", () => {
  inspectorLoads.count += 1;
  return new Promise(() => {});
});

vi.mock("@/components/map/VenuePeekPintPrice", () => {
  inspectorLoads.price += 1;
  return new Promise(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
});

it("waits for the pins on desktop, and fetches the panel only once the real map has drawn", async () => {
  vi.stubGlobal("requestIdleCallback", (callback: () => void) => {
    callback();
    return 0;
  });
  await import("@/components/PubMaxingShell");
  const { warmIntentPanels } = await import("@/components/map/pubmap/intentPanels");
  warmIntentPanels();
  expect(inspectorLoads).toEqual({ count: 0, price: 0 });
  window.dispatchEvent(new Event("pubmax:pins-visible"));
  await vi.waitFor(() => expect(inspectorLoads).toEqual({ count: 0, price: 1 }));
  window.dispatchEvent(new Event("pubmax:basemap-drawn"));
  await vi.waitFor(() => expect(inspectorLoads).toEqual({ count: 1, price: 1 }));
});
