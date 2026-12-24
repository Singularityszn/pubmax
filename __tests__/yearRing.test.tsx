// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import YearRing from "@/components/year/YearRing";
import { yearJourney } from "@/lib/yearJourney";

class Observer {
  observe() {}
  disconnect() {}
}

let container: HTMLElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  root = createRoot(container);
  vi.stubGlobal("IntersectionObserver", Observer);
  vi.stubGlobal("ResizeObserver", Observer);
  // Reduced motion draws only when told to, so a missed redraw shows.
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("reduce"), addEventListener() {}, removeEventListener() {} }));
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

it("gives every card its own place when a late pub name takes a place in a full ring", () => {
  // Nine pubs, one a day. The newest comes from a crawl, so its name arrives last.
  const pubs = Array.from({ length: 9 }, (_, index) => `venue-${index}`);
  const journey = yearJourney({
    year: 2026, today: "2026-12-24", nightsKeptDays: [], diary: [], drops: [],
    crawls: pubs.map((id, index) => ({ stopIds: [id], visited: [id], startedAt: `2026-03-1${index}T19:00:00.000Z` })),
  });
  const newest = pubs.at(-1)!;
  const all = Object.fromEntries(pubs.map((id) => [id, `Pub ${id}`]));
  const names = Object.fromEntries(Object.entries(all).filter(([id]) => id !== newest));
  const places = () =>
    [...container.querySelectorAll<HTMLElement>(".yearRingCard")].map((card) => card.style.transform);

  act(() => root.render(<YearRing scene="pubs" journey={journey} names={names} photos={{}} />));
  const before = places();
  expect(new Set(before).size).toBe(18);

  act(() => root.render(<YearRing scene="pubs" journey={journey} names={all} photos={{}} />));
  expect(container.textContent).toContain(`Pub ${newest}`);
  expect(places()).toEqual(before);
});
