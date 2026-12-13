// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

import MapFallbackCard from "@/components/map/MapFallbackCard";
import { MapRecoveryProvider } from "@/components/map/MapRecovery";
import type { Venue } from "@/lib/venues";

it("does not show a fallback price without evidence for that price", () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    act(() => root.render(createElement(MapFallbackCard, {
      heading: "Map unavailable",
      message: "Try again.",
      venues: [
        { id: "fake-pub", name: "Fake Pub", primaryBorough: "Camden", cheapestPrice: 4.6 } as Venue,
        { id: "other-pub", name: "Other Pub", primaryBorough: "Camden", cheapestPrice: 5,
          cheapestPint: "Lager", priceSource: "Pub menu", priceObservedAt: new Date().toISOString().slice(0, 10) } as Venue,
      ],
      onSelectVenue: vi.fn(),
    })));
    expect(host.querySelector(".mapFallbackVenueMeta")?.textContent).not.toContain("£4.60");
    expect(host.querySelectorAll(".mapFallbackVenueMeta")[1]?.textContent).toContain("£5.00");
    expect(host.textContent).not.toContain("Pub menu");
  } finally {
    act(() => root.unmount());
    host.remove();
  }
});

it("keeps recovery rows in the chosen area and hides them while the next city loads", () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const select = vi.fn();
  const venues = [
    { id: "near", name: "Near", latitude: 51.5, longitude: -0.12, cheapestPrice: 5, prices: [] } as unknown as Venue,
    { id: "far", name: "Far", latitude: 51.5, longitude: -0.3, cheapestPrice: 2, prices: [] } as unknown as Venue,
  ];
  const value = { venues, input: [venues, [-0.12, 51.5], undefined, null, "pint", "ready", "nearest", null, null, undefined, { maxDrinkPence: null, noun: "pint", status: "ready" }], center: [-0.12, 51.5], centerLabel: "the map centre", ready: true, initialShardReady: true, nearbyLoading: false, openingLocationPromptActive: false, pending: false, failed: false, onSelect: select, onRetry: vi.fn(), onRetryMap: vi.fn() } satisfies Parameters<typeof MapRecoveryProvider>[0]["value"];
  const render = (ready: boolean) => act(() => root.render(createElement(MapRecoveryProvider, { value: { ...value, ready } }, createElement(MapFallbackCard, { heading: "Map unavailable", message: "Try again.", venues, onSelectVenue: select }))));
  try {
    render(true);
    expect(host.textContent).toContain("Near");
    expect(host.textContent).not.toContain("Far");
    act(() => host.querySelector<HTMLButtonElement>(".mapFallbackVenue")!.click());
    expect(select).toHaveBeenCalledWith("near");
    render(false);
    expect(host.textContent).not.toContain("Near");
    expect(host.textContent).toContain("No prices loaded here yet.");
  } finally {
    act(() => root.unmount());
    host.remove();
  }
});

it("offers the directory and retry before venue rows and preserves all fallback actions", () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const retry = vi.fn();
  const select = vi.fn();
  const venues = Array.from({ length: 6 }, (_, index) => ({
    id: `pub-${index}`, name: `Pub ${index}`, primaryBorough: "Camden", cheapestPrice: 5,
  } as Venue));
  try {
    act(() => root.render(createElement(MapFallbackCard, {
      heading: "Map unavailable",
      message: "The map could not load its tiles.",
      detail: "Both styles failed",
      venues,
      onSelectVenue: select,
      onRetry: retry,
    })));
    expect(host.textContent).toContain("The map could not load its tiles. Pick a pub from the list below.");
    const browse = host.querySelector<HTMLAnchorElement>(".mapFallbackBrowse")!;
    const retryButton = host.querySelector<HTMLButtonElement>(".mapFallbackRetry")!;
    const firstVenue = host.querySelector<HTMLButtonElement>(".mapFallbackVenue")!;
    expect(browse.getAttribute("href")).toBe("/pubs");
    expect(browse.compareDocumentPosition(firstVenue) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(retryButton.compareDocumentPosition(firstVenue) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    act(() => retryButton.click());
    expect(retry).toHaveBeenCalledOnce();
    act(() => firstVenue.click());
    expect(select).toHaveBeenCalledWith("pub-0");
    const disclosure = host.querySelector<HTMLButtonElement>(".mapFallbackDisclosureToggle")!;
    expect(disclosure.getAttribute("aria-expanded")).toBe("false");
    act(() => disclosure.click());
    expect(disclosure.getAttribute("aria-expanded")).toBe("true");
    expect(host.querySelector(".mapFallbackDetail")?.textContent).toBe("Both styles failed");
    act(() => disclosure.click());
    expect(host.querySelector(".mapFallbackDetail")).toBeNull();
    act(() => root.render(createElement(MapFallbackCard, {
      heading: "Map unavailable",
      message: "WebGL is unavailable.",
      venues,
      onSelectVenue: select,
      onRetry: null,
    })));
    expect(host.textContent).toContain("WebGL is unavailable. Pick a pub from the list below.");
    expect(host.querySelector(".mapFallbackRetry")).toBeNull();
    expect(host.querySelector(".mapFallbackBrowse")?.getAttribute("href")).toBe("/pubs");
  } finally {
    act(() => root.unmount());
    host.remove();
  }
});
