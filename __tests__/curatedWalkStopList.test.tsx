// @vitest-environment jsdom

import { act, createElement, Fragment } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import CuratedWalkPanel from "@/components/map/route/CuratedWalkPanel";
import { useCuratedWalkFocus } from "@/components/map/route/useCuratedWalkFocus";
import { curatedCrawls } from "@/lib/curatedCrawls";
import type { Venue } from "@/lib/venues";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const crawl = curatedCrawls.find((entry) => entry.id === "london-christmas-walk")!;
const walk = crawl.walk!;
const first = walk.stops[0]!;
const second = walk.stops[1]!;

function pub(id: string, name: string, stop: typeof first, cheapestPrice: number | null): Venue {
  return {
    id, name, kind: "pub", latitude: stop.latitude, longitude: stop.longitude,
    cheapestPrice, priceSource: "Pub menu", priceObservedAt: "2026-01-01",
  } as Venue;
}

const venues = [
  pub("venue-a", "The Punch", first, 6.8),
  pub("venue-b", "The Nag", first, null),
  pub("venue-c", "The Crown", second, 6.45),
];

let host: HTMLDivElement;
let root: Root;
let selections: string[];

function Harness() {
  const selection = useCuratedWalkFocus(walk, () => {}, () => {}, () => {}, () => {});
  const selectStop = (id: string) => {
    selections.push(id);
    selection.selectRouteStop(id);
  };
  return createElement(Fragment, null,
    createElement("button", {
      "data-marker-stop-id": first.id,
      onClick: () => selectStop(first.id),
    }, first.name),
    createElement(CuratedWalkPanel, {
      crawl, walk, venues, mapped: true, onMap: () => {}, onHide: () => {},
      selectedStopId: selection.selectedWalkStopId,
      selectedStopToken: selection.selectedWalkStopToken,
      onSelectStop: selectStop,
    }),
  );
}

function stopButton(id: string): HTMLButtonElement {
  return host.querySelector<HTMLButtonElement>(`[data-stop-id="${id}"] > button`)!;
}

function pubNames(): string[] {
  return Array.from(host.querySelectorAll("[data-venue-id]"), (row) => row.textContent ?? "");
}

beforeEach(() => {
  // A listed price is current for 180 days (lib/priceTier.ts). These fixtures were read on 1 Jan 2026.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-02-01T12:00:00Z"));
  selections = [];
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root.render(createElement(Harness)));
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("counts each stop's pubs and opens only the selected stop's list", () => {
  expect(stopButton(first.id).textContent).toContain("2 pubsfrom £6.80");
  expect(stopButton(second.id).textContent).toContain("1 pubfrom £6.45");
  expect(pubNames()).toEqual([]);

  act(() => stopButton(first.id).click());
  expect(stopButton(first.id).getAttribute("aria-expanded")).toBe("true");
  expect(pubNames()).toEqual(["The Punch0 m£6.80", "The Nag0 mPrice TBD"]);

  act(() => stopButton(second.id).click());
  expect(stopButton(first.id).getAttribute("aria-expanded")).toBe("false");
  expect(pubNames()).toEqual(["The Crown0 m£6.45"]);
});

it.each([
  { priceSource: undefined, priceObservedAt: undefined, summary: "Pints from £6.45" },
  { priceSource: "Pub menu", priceObservedAt: undefined, summary: "Pints from £1.10" },
  { priceSource: undefined, priceObservedAt: "2026-11-20", summary: "Pints from £6.45" },
])("shows a walk pub price with incomplete provenance as the figure alone ($priceSource, $priceObservedAt)", ({ priceSource, priceObservedAt, summary }) => {
  const unsourced = {
    ...pub("venue-unsourced", "The Unsourced Arms", first, 1.1),
    priceSource,
    priceObservedAt,
  };
  act(() => root.render(createElement(CuratedWalkPanel, {
    crawl, walk, venues: [...venues, unsourced], mapped: true,
    onMap: () => {}, onHide: () => {}, onSelectStop: () => {}, selectedStopId: first.id,
  })));

  const row = host.querySelector<HTMLButtonElement>('[data-venue-id="venue-unsourced"]')!;
  expect(row.textContent).toBe("The Unsourced Arms0 m£1.10");
  expect(host.querySelector(".curatedWalkSummary")!.textContent).toContain(summary);
});
