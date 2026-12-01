// @vitest-environment jsdom
import { act, createElement, useEffect, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import MapToolbar from "@/components/map/MapToolbar";
import { applyDrinkLane } from "@/lib/drinkLanes";
import type { DrinkCategory } from "@/lib/drinks";
import { FOCUS_TRAP_EXEMPT_ATTRIBUTE } from "@/lib/useFocusTrap";
import { initialFilters, type Filters } from "@/lib/venues";
import { computeZonePintIndex } from "@/lib/zones";

// QA journeys F04. The drink tray closes when a pub drawer or the planner
// opens, and the bar stays a live surface beside the desktop drawer.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const noop = () => undefined;

function props(overrides: Record<string, unknown> = {}) {
  return {
    query: "",
    onQueryChange: noop,
    searchContent: createElement("input", { "aria-label": "Search pubs" }),
    favoritePint: null,
    onFavoritePintChange: noop,
    drinkFiltersActive: false,
    drinkCategory: "",
    drinkBrand: "",
    onDrinkBrandChange: noop,
    onDrinkLaneChange: noop,
    drinkLaneStatus: "ready",
    spoonsValueOn: false,
    spoonsValueLens: { status: "idle" },
    onSpoonsValueChange: noop,
    personaId: null,
    onPersonaSelect: noop,
    personaTonightCategory: null,
    planningOpen: false,
    detailOpen: false,
    desktopLaneActive: true,
    drawerBesideMap: true,
    onTogglePlanning: noop,
    filters: initialFilters,
    onFiltersChange: noop,
    searchSettled: true,
    filteredVenueCount: 10,
    searchableVenueCount: 10,
    zoneIndex: {},
    experienceLens: "all",
    experienceSummary: "",
    onExperienceLensChange: noop,
    ...overrides,
  } as never;
}

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

function render(overrides: Record<string, unknown> = {}) {
  act(() => root.render(createElement(MapToolbar, props(overrides))));
}

function drinkButton(): HTMLButtonElement {
  const button = host.querySelector<HTMLButtonElement>(".mapToolbarDrinkLaneBtn");
  if (!button) throw new Error("no drink button");
  return button;
}

const trayOpen = () => host.querySelector(".drinkLanePicker") !== null;

describe("the drink tray and a surface that opens", () => {
  it.each(["food", "no-alcohol"])("removes the drink tray and pint controls when %s owns the map", async (experienceLens) => {
    const kinds = {
      venueKindVisibility: { pub: true, bar: true, food: true, restaurant: true },
      onVenueKindVisibilityChange: noop,
      zoneIndex: computeZonePintIndex([]),
    };
    await act(async () => render(kinds));
    act(() => drinkButton().click());
    expect(trayOpen()).toBe(true);
    render({ ...kinds, experienceLens });
    expect(host.querySelector(".mapToolbarDrinkLaneBtn")).toBeNull();
    expect(trayOpen()).toBe(false);
    expect(host.querySelector(".drinkShapeChips")).toBeNull();
    const filters = host.querySelector<HTMLButtonElement>(".mapVenueKindFilterBtn")!;
    act(() => filters.click());
    const panel = host.querySelector(".mapVenueKindFilterPanel")!;
    expect(panel.querySelector(".mapExperienceLensOption.isSelected")?.textContent).toBe(experienceLens === "food" ? "Food" : "No alcohol");
    expect(panel.querySelector(".zonePicker")).toBeNull();
    render(kinds);
    expect(drinkButton()).not.toBeNull();
  });

  it("dismisses with Escape and restores the toggle focus", () => {
    render();
    act(() => drinkButton().click());
    act(() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(trayOpen()).toBe(false);
    expect(document.activeElement).toBe(drinkButton());
  });

  it("dismisses on outside pointer input without consuming the next action", () => {
    const outside = document.createElement("button");
    document.body.append(outside);
    const clicked = vi.fn();
    outside.addEventListener("click", clicked);
    render();
    act(() => drinkButton().click());
    act(() => {
      outside.dispatchEvent(new Event("pointerdown", { bubbles: true }));
      outside.click();
    });
    expect(trayOpen()).toBe(false);
    expect(clicked).toHaveBeenCalledOnce();
    outside.remove();
  });

  it("minimises with its close button and returns focus to the drink toggle", () => {
    render();
    act(() => drinkButton().click());
    const close = host.querySelector<HTMLButtonElement>('[aria-label="Close drink choices"]');
    expect(close).not.toBeNull();
    act(() => close!.click());
    expect(trayOpen()).toBe(false);
    expect(drinkButton().getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(drinkButton());
    act(() => drinkButton().click());
    expect(trayOpen()).toBe(true);
  });

  it("closes when a pub drawer opens, and can be reopened beside it", () => {
    render();
    act(() => drinkButton().click());
    expect(trayOpen()).toBe(true);

    render({ detailOpen: true });
    expect(trayOpen()).toBe(false);

    act(() => drinkButton().click());
    expect(trayOpen()).toBe(true);
    // Still open on the next render: only the opening edge closes it.
    render({ detailOpen: true });
    expect(trayOpen()).toBe(true);
  });

  it("closes when the planner opens", () => {
    render();
    act(() => drinkButton().click());
    render({ planningOpen: true });
    expect(trayOpen()).toBe(false);
  });

  it("closes when a landmark story opens", () => {
    render();
    act(() => drinkButton().click());
    render({ storyOpen: true });
    expect(trayOpen()).toBe(false);
  });

  it("closes when a pub drawer hands the map straight to the planner", () => {
    render({ detailOpen: true });
    act(() => drinkButton().click());
    expect(trayOpen()).toBe(true);

    render({ detailOpen: false, planningOpen: true });
    expect(trayOpen()).toBe(false);
  });

  it("closes when the planner hands the map straight to a pub drawer", () => {
    render({ planningOpen: true });
    act(() => drinkButton().click());
    expect(trayOpen()).toBe(true);

    render({ planningOpen: false, detailOpen: true });
    expect(trayOpen()).toBe(false);
  });

  it("stays open while a surface that was already open stays open", () => {
    render({ detailOpen: true });
    act(() => drinkButton().click());
    render({ detailOpen: true, filteredVenueCount: 11 });
    expect(trayOpen()).toBe(true);
  });
});

describe("the bar beside the desktop drawer", () => {
  const exempt = (node: Element | null) => node?.hasAttribute(FOCUS_TRAP_EXEMPT_ATTRIBUTE);

  it("is an exempt surface of the drawer's focus trap on the desktop lane", () => {
    render({ detailOpen: true });
    expect(exempt(host.querySelector(".mapToolbar"))).toBe(true);
  });

  it("is an exempt surface beside the side drawer below the desktop lane", () => {
    render({ detailOpen: true, desktopLaneActive: false, drawerBesideMap: true });
    expect(exempt(host.querySelector(".mapToolbar"))).toBe(true);
  });

  it("is not exempt while the drawer is a bottom sheet with no lane beside it", () => {
    render({ detailOpen: true, desktopLaneActive: false, drawerBesideMap: false });
    expect(exempt(host.querySelector(".mapToolbar"))).toBe(false);
  });
});

describe("the map canvas beside an open drawer", () => {
  let shell: HTMLDivElement;
  let canvas: HTMLDivElement;

  beforeEach(() => {
    shell = document.createElement("div");
    shell.className = "appShell";
    const stage = document.createElement("section");
    stage.className = "mapStage";
    canvas = document.createElement("div");
    canvas.className = "maplibreMap";
    stage.append(canvas);
    document.body.append(shell);
    shell.append(host, stage);
  });

  afterEach(() => shell.remove());

  const canvasExempt = () => canvas.hasAttribute(FOCUS_TRAP_EXEMPT_ATTRIBUTE);

  it("stays live beside the side drawer below the desktop lane, where no list stands beside the map", () => {
    render({ detailOpen: true, desktopLaneActive: false, drawerBesideMap: true });
    expect(canvasExempt()).toBe(true);
    render({ detailOpen: false, desktopLaneActive: false, drawerBesideMap: true });
    expect(canvasExempt()).toBe(false);
  });

  it("is held by the trap while the drawer is a bottom sheet", () => {
    render({ detailOpen: true, desktopLaneActive: false, drawerBesideMap: false });
    expect(canvasExempt()).toBe(false);
  });
});

// QA journeys F24. The tray offers each drink once, as the lane picker's text
// tabs, and still reaches what the chosen drink adds.
let filtersSeen: Filters = initialFilters;

function StatefulToolbar() {
  const [filters, setFilters] = useState<Filters>(initialFilters);
  useEffect(() => {
    filtersSeen = filters;
  });
  return createElement(
    MapToolbar,
    props({
      filters,
      onFiltersChange: setFilters,
      drinkCategory: filters.drinkCategory,
      onDrinkLaneChange: (lane: DrinkCategory) =>
        setFilters((current) => applyDrinkLane(current, lane)),
    }),
  );
}

function laneTab(label: string): HTMLButtonElement {
  const tab = [
    ...host.querySelectorAll<HTMLButtonElement>(".drinkLanePickerOption"),
  ].find((button) => button.textContent === label);
  if (!tab) throw new Error(`no ${label} tab`);
  return tab;
}

function refinement(label: string): HTMLButtonElement {
  const chip = [
    ...host.querySelectorAll<HTMLButtonElement>(".drinkSubtypeChip"),
  ].find((button) => button.textContent === label);
  if (!chip) throw new Error(`no ${label} refinement`);
  return chip;
}

const pintRefinements = () => host.querySelector(".drinkSubtypeChips") !== null;
const topShelf = () =>
  [...host.querySelectorAll("button")].some((button) =>
    button.textContent?.includes("Top shelf"),
  );

describe("the drink tray's choices", () => {
  beforeEach(() => {
    act(() => root.render(createElement(StatefulToolbar)));
  });

  it("offers the drinks once, as lane tabs, with nothing extra at rest", () => {
    act(() => drinkButton().click());
    expect(host.querySelector(".mapToolbar .drinkLanePicker")).not.toBeNull();
    expect(host.querySelector(".mapToolbar .drinkShapeChips")).toBeNull();
    expect(pintRefinements()).toBe(false);
    expect(topShelf()).toBe(false);
  });

  it("shows the pint refinements and Top shelf once Pints is pressed", () => {
    act(() => drinkButton().click());
    act(() => laneTab("Pints").click());
    expect(pintRefinements()).toBe(true);
    expect(topShelf()).toBe(true);
  });

  it("returns the filters to rest when a pint refinement is pressed off again", () => {
    act(() => drinkButton().click());
    act(() => laneTab("Pints").click());
    act(() => refinement("IPA").click());
    expect(filtersSeen).toMatchObject({ drinkCategory: "beer", drinkSubtype: "beer-ipa" });
    act(() => refinement("IPA").click());
    expect(filtersSeen).toEqual(initialFilters);

    act(() => refinement("Top shelf").click());
    expect(filtersSeen).toMatchObject({ drinkCategory: "beer", topShelfOnly: true });
    act(() => refinement("Top shelf").click());
    expect(filtersSeen).toEqual(initialFilters);
    expect(pintRefinements()).toBe(true);
  });

  it("drops the pint refinements for another lane and when the tray reopens", () => {
    act(() => drinkButton().click());
    act(() => laneTab("Pints").click());
    act(() => laneTab("Wine").click());
    expect(pintRefinements()).toBe(false);

    act(() => laneTab("Pints").click());
    expect(pintRefinements()).toBe(true);
    act(() => drinkButton().click());
    act(() => drinkButton().click());
    expect(pintRefinements()).toBe(false);
  });

  it("selects soft drinks without showing the retired page link or pint refinements", () => {
    act(() => drinkButton().click());
    act(() => laneTab("Soft drinks").click());
    expect(host.textContent).toContain("Drink: Soft drinks");
    expect(host.querySelector('a[href="/soft-drinks-and-water"]')).toBeNull();
    expect(host.querySelector(".mapToolbar .drinkShapeChips")).toBeNull();
  });
});
