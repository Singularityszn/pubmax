// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";
import { describe, expect, it, vi } from "vitest";

import MapVenueList from "@/components/map/MapVenueList";
import { buildUkBasePubListModel } from "@/lib/mapVenueList";
import type {
  MapVenueListModel,
  UkBasePubListModel,
} from "@/lib/mapVenueList";

const emptyBase: UkBasePubListModel = {
  rows: [],
  total: 0,
  shown: 0,
  truncated: false,
};

describe("MapVenueList", () => {
  it("puts €6 ahead of €8 and explains an unpriced view only after it loads", () => {
    const pub = { name: "Pub", lng: -6.26, lat: 53.34, address: "", curatedVenueId: "", kind: "pub" as const, currency: "EUR" as const };
    const render = (priced: boolean, ukBaseStatus: "ready" | "loading" = "ready") => new JSDOM(renderToStaticMarkup(createElement(MapVenueList, {
      model: { rows: [], total: 0, shown: 0, truncated: false, coverageNote: null, uncappedPints: true },
      ukBaseModel: buildUkBasePubListModel([
        { ...pub, id: "venue-ie-n1", listedPint: priced ? [800, "2026-12-01"] : undefined },
        { ...pub, id: "venue-ie-n2", kind: "bar", lng: -6.27, listedPint: priced ? [600, "2026-12-01"] : undefined },
      ], [pub.lng, pub.lat]),
      sortMode: "cheapest", ukBaseStatus, cityName: "Dublin", open: true, loaded: true,
      onOpenChange: () => {}, onSelectVenue: () => {}, onSelectUkBasePub: () => {}, onPrefetchVenue: () => {},
    }))).window.document;
    expect(render(true).querySelector(".mapVenueListTitle")?.textContent).toBe("Pubs near Dublin");
    expect(render(true).querySelector(".mapVenueListItem")?.textContent).toContain("€6.00");
    expect(render(false).body.textContent).toContain("No pint prices in this view.");
    expect(render(false, "loading").body.textContent).not.toContain("No pint prices");
  });

  it.each([false, true])("refreshes a held estimate and releases it for another drink on phone=%s", (phone) => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.useFakeTimers();
    vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }));
    const pub = { id: "base", name: "Base pub", lng: -0.13, lat: 51.513, address: "", curatedVenueId: "", kind: "pub" as const };
    const initial = { id: pub.id, name: pub.name, priceLabel: "Other pub", rankGbp: null, pub };
    const model = { rows: [], total: 0, shown: 0, truncated: false, coverageNote: null, uncappedPints: true };
    const host = document.createElement("div"); document.body.append(host);
    const root = createRoot(host);
    const render = (base: typeof initial, whisky = false) => act(() => root.render(createElement(MapVenueList, {
      model: whisky ? { ...model, uncappedPints: false, drinkList: false, nonPintLens: true } : model,
      ukBaseModel: { rows: [base], total: 1, shown: 1, truncated: false }, cityName: "London", open: true, phone, loaded: true,
      onOpenChange: () => {}, onSelectVenue: () => {}, onSelectUkBasePub: () => {}, onPrefetchVenue: () => {},
    })));
    try {
      render(initial);
      const row = document.querySelector<HTMLButtonElement>('[data-venue-id="base"]')!;
      act(() => row.focus());
      const updated = { ...initial, priceLabel: "£4.50", pub: { ...pub, mapEstimateLabel: "£4.50" } };
      render(updated);
      expect(document.querySelector('[data-venue-id="base"]')).toBe(row);
      expect(row.textContent).toContain("£4.50");
      render(updated, true);
      expect(document.body.textContent).not.toContain("£4.50");
    } finally { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); vi.useRealTimers(); }
  });

  it("shows one price on a phone while the linked base pin retires, and keeps a different pub with the same name", () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }));
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const base = ["venue-example", "venue-elsewhere"].map((curatedVenueId, index) => {
      const id = `base-${index}`;
      const name = "Example pub";
      return { id, name, priceLabel: "Other pub", pub: { id, name, lng: -1.55, lat: 53.8, address: "", curatedVenueId, kind: "pub" as const } };
    });
    const id = "venue-ie-n1300613610";
    base.push({ id, name: "Dame Tavern", priceLabel: "€7.30", pub: { id, name: "Dame Tavern", lng: -6.26, lat: 53.34, address: "", curatedVenueId: "", kind: "pub" } });
    act(() => root.render(createElement(MapVenueList, {
      model: { uncappedPints: true, rows: [{ id: "venue-example", name: "Example pub", typeLabel: "Pub", priceLabel: "£5.00", anchor: null,
        priceEvidence: { priceGbp: 5, priceLabel: "£5.00" } },
        { id, name: "Dame Tavern", typeLabel: "Pub", priceLabel: "No price yet", anchor: null }], total: 2, shown: 2, truncated: false, coverageNote: null },
      phone: true, ukBaseModel: { rows: base, total: 3, shown: 3, truncated: false }, cityName: "Leeds", open: true, loaded: true,
      onOpenChange: () => {}, onSelectVenue: () => {}, onSelectUkBasePub: () => {}, onPrefetchVenue: () => {},
    })));
    try {
      expect(document.body.textContent).toContain("£5.00");
      expect(document.querySelectorAll(".mapVenueListItem .mapVenueThumbnail")).toHaveLength(1);
      expect(document.querySelector('[data-venue-id="venue-example"] .mapVenueThumbnail:empty[aria-hidden="true"]')).not.toBeNull();
      expect(document.querySelector(".mapVenueListItem .mapVenueThumbnail:not(:empty)")).toBeNull();
      const ids = Array.from(document.querySelectorAll<HTMLElement>(".mapVenueListItem"), (row) => row.dataset.venueId);
      expect(ids.sort()).toEqual(["base-1", "venue-example", id]);
      expect(document.querySelector(`[data-venue-id="${id}"]`)?.textContent).toContain("€7.30");
      expect(document.body.textContent).not.toContain("Example source");
      expect(document.body.textContent).not.toContain("26 Jul 2026");
    } finally {
      act(() => root.unmount());
      host.remove();
      vi.unstubAllGlobals();
    }
  });

  it.each(["pointer", "touch", "keyboard"])("holds visible rows during %s interaction until the reader leaves", (kind) => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.useFakeTimers();
    const rows = Array.from({ length: 45 }, (_, i) => ({ id: `venue-${i}`, name: `Pub ${i}`, typeLabel: "Pub", priceLabel: "No price", anchor: null, distanceKm: i + 1 }));
    const model = { rows, total: rows.length, shown: rows.length, truncated: false, coverageNote: null, uncappedPints: true };
    const base = { id: "base", name: "Near", priceLabel: "Other pub", distanceKm: 0, pub: { id: "base", name: "Near", lng: -0.13, lat: 51.513, address: "", curatedVenueId: "", kind: "pub" as const } };
    const host = document.createElement("div"); document.body.append(host);
    const root = createRoot(host); const selected = vi.fn(); const filterState = {};
    const render = (withBase: boolean) => act(() => root.render(createElement(MapVenueList, { model, ukBaseModel: withBase ? { rows: [base], total: 1, shown: 1, truncated: false } : emptyBase, cityName: "London", open: true, loaded: true, filterState, onOpenChange: () => {}, onSelectVenue: selected, onSelectUkBasePub: () => {}, onPrefetchVenue: () => {} })));
    try {
      render(false);
      const list = host.querySelector('ul[aria-label="Places"]')!;
      const row = host.querySelector<HTMLButtonElement>('[data-venue-id="venue-0"]')!;
      if (kind === "pointer") act(() => list.dispatchEvent(new MouseEvent("pointerover", { bubbles: true })));
      if (kind === "touch") act(() => row.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true })));
      if (kind === "keyboard") act(() => row.focus());
      render(true);
      expect(host.querySelector(".mapVenueListItem")?.getAttribute("data-venue-id")).toBe("venue-0");
      if (kind === "touch") act(() => window.dispatchEvent(new MouseEvent("pointerup", { bubbles: true })));
      act(() => row.click());
      expect(selected).toHaveBeenCalledWith("venue-0");
      if (kind === "pointer") act(() => list.dispatchEvent(new MouseEvent("pointerout", { bubbles: true })));
      if (kind === "keyboard") act(() => row.blur());
      act(() => vi.advanceTimersByTime(300));
      expect(host.querySelector(".mapVenueListItem")?.getAttribute("data-venue-id")).toBe("base");
    } finally { act(() => root.unmount()); host.remove(); vi.useRealTimers(); }
  });

  it("lists the UK layer's priced pubs within a pint cap, and waits for that layer before it says that none match", () => {
    const pub = { id: "base", name: "The George", lng: -3.8, lat: 51.8, address: "", curatedVenueId: "", kind: "pub" as const };
    const base = { id: pub.id, name: pub.name, priceLabel: "£5.50", rankGbp: 5.5, pub };
    const render = (pintCapPence: number, ukBaseStatus: "ready" | "loading" = "ready") => new JSDOM(renderToStaticMarkup(createElement(MapVenueList, {
      model: { rows: [], total: 0, shown: 0, truncated: false, coverageNote: null, drinkList: true, pintCapPence, emptyMessage: "No pint prices in view." },
      ukBaseModel: { rows: [base], total: 1, shown: 1, truncated: false }, ukBaseStatus, cityName: "Wales", open: true, loaded: true,
      onOpenChange: () => {}, onSelectVenue: () => {}, onSelectUkBasePub: () => {}, onPrefetchVenue: () => {},
    }))).window.document;
    const within = render(600);
    expect(within.querySelector('[data-venue-id="base"]')?.textContent).toContain("£5.50");
    expect(within.querySelector('[role="status"]')?.textContent).toBe("1 venue");
    expect(render(500).querySelector(".mapVenueListEmpty")?.textContent).toBe("No pint prices in view.");
    expect(render(500, "loading").querySelector(".mapVenueListEmpty")).toBeNull();
  });

  it("says the pubs did not load, never that nothing matches, when the venue read failed", () => {
    const curated: MapVenueListModel = {
      rows: [], total: 0, shown: 0, truncated: false, coverageNote: null,
      drinkList: true, emptyMessage: "No pint prices in view.",
    };
    const html = renderToStaticMarkup(
      createElement(MapVenueList, {
        model: curated,
        ukBaseModel: emptyBase,
        cityName: "London",
        open: true,
        onOpenChange: () => {},
        loaded: true,
        venueDataFailed: true,
        onRetryVenueData: () => {},
        onSelectVenue: () => {},
        onSelectUkBasePub: () => {},
        onPrefetchVenue: () => {},
      }),
    );
    const panel = new JSDOM(html).window.document;

    expect(panel.querySelector('[role="status"]')?.textContent).toBe("Pubs didn’t load");
    expect(panel.querySelector(".mapVenueListFailed")?.textContent).toBe("Couldn’t load pubs.Retry");
    expect(html).not.toContain("No pint prices in view.");
    expect(html).not.toContain("Nothing matches");
    expect(html).not.toContain("No places here. Move the map.");
    expect([...panel.querySelectorAll("button")].map((button) => button.textContent)).toContain("Retry");
  });
});
