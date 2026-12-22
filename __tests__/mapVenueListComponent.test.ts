// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";
import { describe, expect, it, vi } from "vitest";

import MapVenueList from "@/components/map/MapVenueList";
import type {
  LondonRestaurantListModel,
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
  it("returns focus to visible Layers on close, but not when a pub is selected", () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.createElement("div");
    const layers = document.createElement("div");
    layers.className = "mapLayersControl";
    const trigger = document.createElement("button");
    trigger.className = "mapLayersFab";
    layers.append(trigger);
    document.body.append(layers, host);
    vi.spyOn(trigger, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => { frames.push(callback); return frames.length; });
    vi.stubGlobal("cancelAnimationFrame", () => {});
    const root = createRoot(host);
    const model = { rows: [{ id: "pub", name: "Pub", typeLabel: "Pub", priceLabel: "£5.00", anchor: null }], total: 1, shown: 1, truncated: false, coverageNote: null };
    const sheet = document.createElement("button");
    document.body.append(sheet);
    const select = vi.fn(() => { render(false); sheet.focus(); });
    const render = (open: boolean) => act(() => root.render(createElement(MapVenueList, {
      model, ukBaseModel: emptyBase, cityName: "London", open, loaded: true,
      onOpenChange: () => render(false), onHome: () => render(false), onSelectVenue: select, onSelectUkBasePub: () => {}, onPrefetchVenue: () => {},
    })));
    try {
      render(true);
      act(() => host.querySelector<HTMLButtonElement>('[aria-label="Close venue list"]')!.click());
      act(() => { while (frames.length) frames.shift()!(0); });
      expect(document.activeElement).toBe(trigger);
      render(true);
      const row = host.querySelector<HTMLButtonElement>(".mapVenueListItem")!;
      act(() => { row.focus(); row.click(); });
      act(() => { while (frames.length) frames.shift()!(0); });
      expect(select).toHaveBeenCalledWith("pub");
      expect(document.activeElement).toBe(sheet);
      render(true);
      vi.mocked(trigger.getClientRects).mockReturnValue([] as unknown as DOMRectList);
      act(() => host.querySelector<HTMLButtonElement>('[aria-label="Close venue list"]')!.click());
      act(() => { while (frames.length) frames.shift()!(0); });
      expect(document.activeElement).not.toBe(trigger);
      vi.mocked(trigger.getClientRects).mockReturnValue([{}] as unknown as DOMRectList);
      render(true);
      sheet.setAttribute("inert", "");
      act(() => { sheet.focus(); render(false); });
      act(() => { while (frames.length) frames.shift()!(0); });
      expect(document.activeElement).toBe(trigger);
    } finally { act(() => root.unmount()); host.remove(); layers.remove(); sheet.remove(); vi.unstubAllGlobals(); }
  });

  it("moves focus from a row that leaves the list to the nearest row still drawn", () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const row = (id: string) => ({ id, name: id, typeLabel: "Pub", priceLabel: "£5.00", anchor: null });
    const render = (ids: string[]) => act(() => root.render(createElement(MapVenueList, {
      model: { rows: ids.map(row), total: ids.length, shown: ids.length, truncated: false, coverageNote: null },
      ukBaseModel: emptyBase, cityName: "London", open: true, loaded: true,
      onOpenChange: () => {}, onSelectVenue: () => {}, onSelectUkBasePub: () => {}, onPrefetchVenue: () => {},
    })));
    try {
      render(["a", "b", "c"]);
      act(() => host.querySelector<HTMLButtonElement>('[data-venue-id="b"]')!.focus());
      render(["a", "c"]);
      expect(document.activeElement).toBe(host.querySelector('[data-venue-id="c"]'));
    } finally { act(() => root.unmount()); host.remove(); }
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

  it("shows one listed price on a phone while the linked base pin retires, and keeps a different pub with the same name", () => {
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
    act(() => root.render(createElement(MapVenueList, {
      model: { uncappedPints: true, rows: [{ id: "venue-example", name: "Example pub", typeLabel: "Pub", priceLabel: "£5.00", anchor: null,
        priceEvidence: { priceGbp: 5, priceLabel: "£5.00" } }], total: 1, shown: 1, truncated: false, coverageNote: null },
      phone: true, ukBaseModel: { rows: base, total: 2, shown: 2, truncated: false }, cityName: "Leeds", open: true, loaded: true,
      onOpenChange: () => {}, onSelectVenue: () => {}, onSelectUkBasePub: () => {}, onPrefetchVenue: () => {},
    })));
    try {
      expect(document.body.textContent).toContain("£5.00");
      const ids = Array.from(document.querySelectorAll<HTMLElement>(".mapVenueListItem"), (row) => row.dataset.venueId);
      expect(ids.sort()).toEqual(["base-1", "venue-example"]);
      expect(document.body.textContent).not.toContain("Example source");
      expect(document.body.textContent).not.toContain("26 Jul 2026");
    } finally {
      act(() => root.unmount());
      host.remove();
      vi.unstubAllGlobals();
    }
  });
  it("keeps venue controls bounded and lets a keyboard user reach the next page", () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const rows = Array.from({ length: 60 }, (_, i) => ({ id: `fake-${i}`, name: `Fake pub ${i}`, typeLabel: "Pub", priceLabel: "No price", anchor: null }));
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    try {
      act(() => root.render(createElement(MapVenueList, {
        model: { rows, total: 60, shown: 60, truncated: false, coverageNote: null },
        ukBaseModel: emptyBase, cityName: "Fake city", open: true, loaded: true,
        onOpenChange: () => {}, onSelectVenue: () => {}, onSelectUkBasePub: () => {}, onPrefetchVenue: () => {},
      })));
      expect(host.querySelectorAll(".mapVenueListItem")).toHaveLength(40);
      const next = [...host.querySelectorAll("button")].find((button) => button.textContent === "Next page");
      expect(next).toBeDefined();
      act(() => next!.click());
      expect(host.querySelectorAll(".mapVenueListItem")).toHaveLength(20);
      expect(host.textContent).toContain("Fake pub 59");
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });

  it("returns to page one when the sort changes", () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const rows = Array.from({ length: 60 }, (_, i) => ({ id: `page-${i}`, name: `Pub ${i}`, typeLabel: "Pub", priceLabel: "No price", anchor: null }));
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const props = { model: { rows, total: 60, shown: 60, truncated: false, coverageNote: null, uncappedPints: true }, ukBaseModel: emptyBase, cityName: "London", open: true, loaded: true, onOpenChange: () => {}, onSelectVenue: () => {}, onSelectUkBasePub: () => {}, onPrefetchVenue: () => {} };
    try {
      act(() => root.render(createElement(MapVenueList, { ...props, sortMode: "nearest" })));
      act(() => [...host.querySelectorAll("button")].find((button) => button.textContent === "Next page")!.click());
      expect(host.textContent).toContain("Page 2 of 2");
      act(() => root.render(createElement(MapVenueList, { ...props, sortMode: "cheapest" })));
      expect(host.textContent).toContain("Page 1 of 2");
      act(() => root.render(createElement(MapVenueList, { ...props, sortMode: "nearest" })));
      expect(host.textContent).toContain("Page 1 of 2");
    } finally { act(() => root.unmount()); host.remove(); }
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

  it("uses the latest order on a page or filter change and scrolls to the top", () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const rows = Array.from({ length: 60 }, (_, i) => ({ id: `page-${i}`, name: `Pub ${i}`, typeLabel: "Pub", priceLabel: "No price", anchor: null, distanceKm: i + 1 }));
    const model = { rows, total: rows.length, shown: rows.length, truncated: false, coverageNote: null, uncappedPints: true };
    const base = { id: "base", name: "Near", priceLabel: "Other pub", distanceKm: 0, pub: { id: "base", name: "Near", lng: -0.13, lat: 51.513, address: "", curatedVenueId: "", kind: "pub" as const } };
    const host = document.createElement("div"); document.body.append(host); const root = createRoot(host); const filters = {};
    const render = (withBase: boolean, filterState = filters) => act(() => root.render(createElement(MapVenueList, { model, ukBaseModel: withBase ? { rows: [base], total: 1, shown: 1, truncated: false } : emptyBase, cityName: "London", open: true, loaded: true, filterState, onOpenChange: () => {}, onSelectVenue: () => {}, onSelectUkBasePub: () => {}, onPrefetchVenue: () => {} })));
    try {
      render(false);
      const list = host.querySelector<HTMLElement>(".mapVenueListGroups")!;
      act(() => list.dispatchEvent(new MouseEvent("pointerover", { bubbles: true })));
      const firstPage = new Set([...host.querySelectorAll(".mapVenueListItem")].map((row) => row.getAttribute("data-venue-id")));
      render(true);
      expect(host.querySelector(".mapVenueListItem")?.getAttribute("data-venue-id")).toBe("page-0");
      list.scrollTop = 300;
      act(() => [...host.querySelectorAll("button")].find((button) => button.textContent === "Next page")!.click());
      expect(list.scrollTop).toBe(0);
      expect(host.querySelector(".mapVenueListItem")?.getAttribute("data-venue-id")).toBe("page-39");
      expect(firstPage.has(host.querySelector(".mapVenueListItem")?.getAttribute("data-venue-id") ?? null)).toBe(true);
      render(true, {});
      expect(host.querySelector(".mapVenueListItem")?.getAttribute("data-venue-id")).toBe("page-39");
    } finally { act(() => root.unmount()); host.remove(); }
  });

  it("keeps later rows reachable when earlier rows leave after paging", () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const rows = Array.from({ length: 81 }, (_, i) => ({ id: `item-${i}`, name: `Pub ${i}`, typeLabel: "Pub", priceLabel: "No price", anchor: null, distanceKm: i }));
    const host = document.createElement("div"); document.body.append(host); const root = createRoot(host);
    const render = (remaining: typeof rows) => act(() => root.render(createElement(MapVenueList, { model: { rows: remaining, total: remaining.length, shown: remaining.length, truncated: false, coverageNote: null, uncappedPints: true }, ukBaseModel: emptyBase, cityName: "London", open: true, loaded: true, onOpenChange: () => {}, onSelectVenue: () => {}, onSelectUkBasePub: () => {}, onPrefetchVenue: () => {} })));
    try {
      render(rows);
      act(() => [...host.querySelectorAll("button")].find((button) => button.textContent === "Next page")!.click());
      render(rows.slice(10));
      const next = [...host.querySelectorAll("button")].find((button) => button.textContent === "Next page")!;
      expect(next.disabled).toBe(true);
      expect(host.textContent).toContain("Page 2 of 2");
      expect(host.querySelector('[data-venue-id="item-80"]')).not.toBeNull();
    } finally { act(() => root.unmount()); host.remove(); }
  });

  it.each(["close", "outside pointerup", "outside pointercancel"])("releases a press after %s", (ending) => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.useFakeTimers();
    const host = document.createElement("div"); document.body.append(host); const root = createRoot(host);
    const render = (price: string, open = true) => act(() => root.render(createElement(MapVenueList, { model: { rows: [{ id: "pub", name: "Pub", typeLabel: "Pub", priceLabel: price, anchor: null }], total: 1, shown: 1, truncated: false, coverageNote: null, uncappedPints: true }, ukBaseModel: emptyBase, cityName: "London", open, loaded: true, onOpenChange: () => {}, onSelectVenue: () => {}, onSelectUkBasePub: () => {}, onPrefetchVenue: () => {} })));
    try {
      render("£4.00");
      act(() => host.querySelector(".mapVenueListItem")!.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true })));
      if (ending === "close") { render("£4.00", false); render("£4.00"); }
      else act(() => window.dispatchEvent(new MouseEvent(ending === "outside pointerup" ? "pointerup" : "pointercancel", { bubbles: true })));
      render("£9.00");
      act(() => vi.advanceTimersByTime(300));
      expect(host.textContent).toContain("£9.00");
    } finally { act(() => root.unmount()); host.remove(); vi.useRealTimers(); }
  });

  it.each(["touchend", "touchcancel"])("holds rows through touch pointer cancellation until %s, even if a filter removes the touched row", (ending) => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.useFakeTimers();
    const host = document.createElement("div"); document.body.append(host); const root = createRoot(host);
    const before = {}; const after = {};
    const render = (price: string, id = "pub", filterState = before) => act(() => root.render(createElement(MapVenueList, { model: { rows: [{ id, name: "Pub", typeLabel: "Pub", priceLabel: price, anchor: null }], total: 1, shown: 1, truncated: false, coverageNote: null, uncappedPints: true }, filterState, ukBaseModel: emptyBase, cityName: "London", open: true, loaded: true, onOpenChange: () => {}, onSelectVenue: () => {}, onSelectUkBasePub: () => {}, onPrefetchVenue: () => {} })));
    try {
      render("£4.00");
      const down = new MouseEvent("pointerdown", { bubbles: true }); Object.defineProperty(down, "pointerType", { value: "touch" });
      const row = host.querySelector(".mapVenueListItem")!;
      act(() => row.dispatchEvent(down));
      const cancel = new MouseEvent("pointercancel", { bubbles: true }); Object.defineProperty(cancel, "pointerType", { value: "touch" });
      act(() => window.dispatchEvent(cancel));
      render("£9.00");
      act(() => vi.advanceTimersByTime(300));
      expect(host.textContent).toContain("£4.00");
      render("£5.00", "other", after);
      expect(row.isConnected).toBe(false);
      act(() => row.dispatchEvent(new Event(ending, { bubbles: true })));
      render("£9.00", "other", after);
      act(() => vi.advanceTimersByTime(300));
      expect(host.textContent).toContain("£9.00");
    } finally { act(() => root.unmount()); host.remove(); vi.useRealTimers(); }
  });

  it("places the nearest base pub before forty farther curated pubs", () => {
    const rows = Array.from({ length: 40 }, (_, i) => ({ id: `far-${i}`, name: `Far ${i}`, typeLabel: "Pub", priceLabel: "No price", anchor: null, distanceKm: 1 }));
    const base = { id: "base", name: "Near", priceLabel: "Other pub", distanceKm: 0, pub: { id: "base", name: "Near", lng: -0.13, lat: 51.513, address: "", curatedVenueId: "", kind: "pub" as const } };
    const html = renderToStaticMarkup(createElement(MapVenueList, {
      model: { rows, total: 40, shown: 40, truncated: false, coverageNote: null, uncappedPints: true },
      ukBaseModel: { rows: [base], total: 1, shown: 1, truncated: false }, cityName: "London", open: true, loaded: true,
      onOpenChange: () => {}, onSelectVenue: () => {}, onSelectUkBasePub: () => {}, onPrefetchVenue: () => {},
    }));
    const dom = new JSDOM(html);
    expect(dom.window.document.querySelector(".mapVenueListItem")?.getAttribute("data-venue-id")).toBe("base");
    expect(dom.window.document.querySelectorAll(".mapVenueListItem")).toHaveLength(40);
    dom.window.close();
  });

  it("explains how to list pubs when the national map is below the shard zoom gate", () => {
    const html = renderToStaticMarkup(
      createElement(MapVenueList, {
        model: { rows: [], total: 0, shown: 0, truncated: false, coverageNote: null },
        ukBaseModel: emptyBase,
        ukBaseStatus: "zoom_required",
        cityName: "UK",
        open: true,
        onOpenChange: () => {},
        loaded: true,
        onSelectVenue: () => {},
        onSelectUkBasePub: () => {},
        onPrefetchVenue: () => {},
      }),
    );
    const dom = new JSDOM(html);
    try {
      // The overview deliberately loads no pub rows below zoom 12.
      const panel = dom.window.document.querySelector(".mapVenueListPanel");
      expect(panel?.querySelector('[role="status"]')?.textContent).toBe("Zoom in to list pubs");
      expect(panel?.querySelector(".mapVenueListEmpty")?.textContent).toMatch(/zoom in/i);
      expect(panel?.textContent).not.toContain("Counting them up");
      expect(panel?.textContent).not.toContain("Nothing matches");
    } finally {
      dom.window.close();
    }
  });

  it("announces rendered base pubs as a distinct group without a listed price", () => {
    const curated: MapVenueListModel = {
      rows: [
        {
          id: "venue-curated",
          name: "Curated Arms",
          typeLabel: "Pub",
          priceLabel: "£4.50",
          anchor: null,
        },
      ],
      total: 1,
      shown: 1,
      truncated: false,
      coverageNote: null,
    };
    const base: UkBasePubListModel = {
      rows: [
        {
          id: "venue-uk-n123",
          name: "Base Arms",
          priceLabel: "Other pub",
          pub: {
            id: "venue-uk-n123",
            name: "Base Arms",
            address: "",
            lat: 53.8,
            lng: -1.55,
            curatedVenueId: "",
            kind: "pub",
          },
        },
      ],
      total: 1,
      shown: 1,
      truncated: false,
    };

    const html = renderToStaticMarkup(
      createElement(MapVenueList, {
        model: curated,
        ukBaseModel: base,
        cityName: "UK",
        open: true,
        onOpenChange: () => {},
        loaded: true,
        onSelectVenue: () => {},
        onSelectUkBasePub: () => {},
        onPrefetchVenue: () => {},
      }),
    );

    expect(html).toContain('aria-label="Listed pubs and venues"');
    expect(html).toContain('aria-label="Other pubs and bars"');
    expect(html).toContain("Base Arms");
    expect(html).toContain("Other pub");
  });

  it("gives every restaurant pin in view a row, so a keyboard reader can open it", () => {
    const empty: MapVenueListModel = {
      rows: [],
      total: 0,
      shown: 0,
      truncated: false,
      coverageNote: null,
    };
    const restaurants: LondonRestaurantListModel = {
      rows: [
        {
          id: "venue-osm-n25496840",
          name: "26 Furnival Street",
          priceLabel: "Restaurant · no listed price",
          distanceKm: 0.2,
        },
      ],
      total: 1,
      shown: 1,
      truncated: false,
    };

    const html = renderToStaticMarkup(
      createElement(MapVenueList, {
        model: empty,
        ukBaseModel: emptyBase,
        restaurantModel: restaurants,
        cityName: "London",
        open: true,
        onOpenChange: () => {},
        loaded: true,
        onSelectVenue: () => {},
        onSelectUkBasePub: () => {},
        onPrefetchVenue: () => {},
      }),
    );

    expect(html).toContain('aria-label="Restaurants with no listed price"');
    expect(html).toContain('data-venue-id="venue-osm-n25496840"');
    expect(html).toContain("26 Furnival Street");
    expect(html).toContain("Restaurant · no listed price");
    expect(html).toContain("1 venue");
  });

  it("offers Nearest and Cheapest sort chips when the list has venues", () => {
    const curated: MapVenueListModel = {
      rows: [
        {
          id: "venue-curated",
          name: "Curated Arms",
          typeLabel: "Pub",
          priceLabel: "£4.50",
          anchor: null,
        },
      ],
      total: 1,
      shown: 1,
      truncated: false,
      coverageNote: null,
    };

    const html = renderToStaticMarkup(
      createElement(MapVenueList, {
        model: curated,
        ukBaseModel: emptyBase,
        cityName: "London",
        open: true,
        onOpenChange: () => {},
        loaded: true,
        onSelectVenue: () => {},
        onSelectUkBasePub: () => {},
        onPrefetchVenue: () => {},
        sortMode: "cheapest",
        onSortModeChange: () => {},
      }),
    );

    expect(html).toContain('aria-label="Sort venues on the map"');
    expect(html).toContain("Nearest");
    expect(html).toContain("Cheapest");
    expect(html).toContain('aria-pressed="true"');
  });

  it("keeps an empty list explicit and omits the sort chips", () => {
    const curated: MapVenueListModel = {
      rows: [],
      total: 0,
      shown: 0,
      truncated: false,
      coverageNote: null,
    };

    const html = renderToStaticMarkup(
      createElement(MapVenueList, {
        model: curated,
        ukBaseModel: emptyBase,
        cityName: "London",
        open: true,
        onOpenChange: () => {},
        loaded: true,
        onSelectVenue: () => {},
        onSelectUkBasePub: () => {},
        onPrefetchVenue: () => {},
        sortMode: "nearest",
        onSortModeChange: () => {},
      }),
    );

    expect(html).toContain("Nothing matches");
    expect(html).toContain(
      "No places in view. Move the map to look somewhere else.",
    );
    expect(html).not.toContain('aria-label="Sort venues on the map"');
  });

  it("does not claim an empty view when unlisted pubs could not load", () => {
    const curated: MapVenueListModel = {
      rows: [],
      total: 0,
      shown: 0,
      truncated: false,
      coverageNote: null,
    };

    const html = renderToStaticMarkup(
      createElement(MapVenueList, {
        model: curated,
        ukBaseModel: emptyBase,
        ukBaseStatus: "unavailable",
        cityName: "London",
        open: true,
        onOpenChange: () => {},
        loaded: true,
        onSelectVenue: () => {},
        onSelectUkBasePub: () => {},
        onPrefetchVenue: () => {},
      }),
    );

    expect(html).toContain("Unlisted pubs could not load");
    expect(html).not.toContain("Nothing matches");
    expect(html).not.toContain("No places in view. Move the map to look somewhere else.");
    expect(html.match(/role="status"/g)).toHaveLength(1);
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
    expect(panel.querySelector(".mapVenueListFailed")?.textContent).toBe("The pub list hasn’t loaded, so we can’t say what’s in view.Retry");
    expect(html).not.toContain("No pint prices in view.");
    expect(html).not.toContain("Nothing matches");
    expect(html).not.toContain("No places in view. Move the map to look somewhere else.");
    expect([...panel.querySelectorAll("button")].map((button) => button.textContent)).toContain("Retry");
  });

  it("still says the pubs did not load, with Retry, when unlisted pubs are in view", () => {
    const base: UkBasePubListModel = {
      rows: [{
        id: "venue-uk-n123",
        name: "Base Arms",
        priceLabel: "Other pub",
        pub: { id: "venue-uk-n123", name: "Base Arms", address: "", lat: 51.5, lng: -0.1, curatedVenueId: "", kind: "pub" },
      }],
      total: 1,
      shown: 1,
      truncated: false,
    };
    const html = renderToStaticMarkup(
      createElement(MapVenueList, {
        model: { rows: [], total: 0, shown: 0, truncated: false, coverageNote: null },
        ukBaseModel: base,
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

    expect(html).toContain("Base Arms");
    expect(panel.querySelector(".mapVenueListFailed")?.textContent).toBe("The pub list hasn’t loaded, so pubs with prices are missing here.Retry");
  });

  it("keeps an empty list pending while unlisted pubs are still loading", () => {
    const curated: MapVenueListModel = {
      rows: [],
      total: 0,
      shown: 0,
      truncated: false,
      coverageNote: null,
    };

    const html = renderToStaticMarkup(
      createElement(MapVenueList, {
        model: curated,
        ukBaseModel: emptyBase,
        ukBaseStatus: "loading",
        cityName: "London",
        open: true,
        onOpenChange: () => {},
        loaded: true,
        onSelectVenue: () => {},
        onSelectUkBasePub: () => {},
        onPrefetchVenue: () => {},
      }),
    );

    expect(html).toContain("Counting them up…");
    expect(html).not.toContain("Nothing matches");
    expect(html).not.toContain("No places in view. Move the map to look somewhere else.");
    expect(html.match(/role="status"/g)).toHaveLength(1);
  });

  it("discloses incomplete unlisted-pub coverage beside curated results", () => {
    const curated: MapVenueListModel = {
      rows: [
        {
          id: "venue-curated",
          name: "Curated Arms",
          typeLabel: "Pub",
          priceLabel: "£4.50",
          anchor: null,
        },
      ],
      total: 1,
      shown: 1,
      truncated: false,
      coverageNote: null,
    };

    const html = renderToStaticMarkup(
      createElement(MapVenueList, {
        model: curated,
        ukBaseModel: emptyBase,
        ukBaseStatus: "unavailable",
        cityName: "London",
        open: true,
        onOpenChange: () => {},
        loaded: true,
        onSelectVenue: () => {},
        onSelectUkBasePub: () => {},
        onPrefetchVenue: () => {},
      }),
    );

    expect(html).toContain("Some unlisted pubs could not load");
    expect(html).toContain("Curated Arms");
  });
});
