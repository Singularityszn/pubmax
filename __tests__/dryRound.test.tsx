// @vitest-environment jsdom

import { act, createElement } from "react";
import { type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { WhatsOnRow } from "@/lib/whatsOn";

// THE DRY ROUND (launch review B4): a planner option and a Tonight door that
// plan listed alcohol-free stops only, print the alcohol-free price beside the
// pint at every stop, say "too few" in words, and name the thing in words.
// The server half is __tests__/dryRoundGenerate.test.ts.

const listings = vi.hoisted(() => ({ status: "empty", rows: [] as WhatsOnRow[] }));

vi.mock("next/navigation", () => ({
  usePathname: () => "/plan",
  useRouter: () => ({ prefetch: () => Promise.resolve(), push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/components/nav/SiteNav", () => ({ default: () => null }));
vi.mock("@/components/nav/NowSegment", () => ({ default: () => null }));
vi.mock("@/components/desktop/AreaNewsRail", () => ({ default: () => null }));
vi.mock("@/components/discovery/DealsTonightLane", () => ({ default: () => null }));
vi.mock("@/components/discovery/MusicTonightLane", () => ({ default: () => null }));
vi.mock("@/components/map/useWhatsOnTonight", () => ({
  useWhatsOnTonight: () => ({ ...listings, sourceFreshnessKind: "unknown", kindObservedAt: {}, retry: vi.fn() }),
}));
vi.mock("@/components/out/useOutListings", () => ({
  useOutListings: () => ({
    body: { status: "ready", listingsStatus: "ready", events: [], venueMatch: "ready" },
    failed: false,
    pending: false,
    retry: vi.fn(),
  }),
}));

import PlanDryRoundLedger from "@/components/plan/PlanDryRoundLedger";
import {
  cleanDryRoundPrices,
  dryRoundListedPrices,
  dryRoundSelection,
  dryRoundWire,
  type DryRoundStopPrices,
} from "@/lib/dryRound";
import type { NearDrinkRow } from "@/lib/nearCheapestAnything";

describe("which listed price a pub shows, and which pubs may be stops", () => {
  const rows: NearDrinkRow[] = [
    ["a", 3.2, "2026-09-21", "a.example", "Cheaper, size unstated", null],
    ["a", 4.9, "2026-09-21", "a.example", "Lucky Saint", "bottle"],
    ["a", 5.5, "2026-09-21", "a.example", "Guinness alcohol-free", "pint"],
    ["b", 4.5, "2026-09-21", null, "Erdinger", null],
    ["b", 4.2, "2026-09-21", null, "Becks Blue", null],
    ["c", 0, "2026-09-21", "c.example", "Free sample", "bottle"],
  ];

  it("takes the first stated measure, never comparing two measures by price", () => {
    const listed = dryRoundListedPrices(rows);
    // The unstated row is cheaper, but a stated pint is a different answer and
    // is never weighed against it: the measured row leads.
    expect(listed.get("a")).toMatchObject({ priceGbp: 5.5, measure: "pint", drinkLabel: "Guinness alcohol-free" });
    // Within one measure the lower price wins.
    expect(listed.get("b")).toMatchObject({ priceGbp: 4.2, measure: null, publisher: null });
    // A figure that is not a price is not a listing.
    expect(listed.has("c")).toBe(false);
  });

  it("keeps only listed pubs, in the generator's order, and never pads", () => {
    const listed = dryRoundListedPrices(rows);
    const candidates = ["x", "b", "y", "a"].map((id) => ({ venue: { id, name: `The ${id}` } }));
    expect(dryRoundSelection(candidates, listed, 2)).toEqual({
      ok: true,
      candidates: [candidates[1], candidates[3]],
    });
    expect(dryRoundSelection(candidates, listed, 3)).toEqual({ ok: false, listedNames: ["The b", "The a"] });
  });
});

describe("the wire", () => {
  it("carries the pint only where it names its publisher, and reads back defensively", () => {
    const listed = dryRoundListedPrices([["a", 4.9, "2026-09-21", "a.example", "Lucky Saint", "bottle"]]);
    const wire = dryRoundWire(["a", "a", "missing"], listed, new Map([
      ["a", { pence: 610, source: { label: "Pint Prices", observedAt: "2026-10-02T12:00:00.000Z" } }],
    ]));
    expect(wire.venues).toHaveLength(1);
    expect(cleanDryRoundPrices(JSON.parse(JSON.stringify(wire)))?.get("a")).toEqual({
      alcoholFree: { priceGbp: 4.9, drinkLabel: "Lucky Saint", measure: "bottle", publisher: "a.example", observedOn: "2026-09-21" },
      pint: { pence: 610, publisher: "Pint Prices", observedAt: "2026-10-02T12:00:00.000Z" },
    });
    const noPint = dryRoundWire(["a"], listed, new Map([["a", { pence: 610, source: null }]]));
    expect(noPint.venues[0]?.pint).toBeNull();
    const undated = dryRoundWire(["a"], listed, new Map([["a", { pence: 450, source: { label: "Pint Prices", observedAt: null } }]]));
    expect(cleanDryRoundPrices(JSON.parse(JSON.stringify(undated)))?.get("a")?.pint).toEqual({
      pence: 450, publisher: "Pint Prices", observedAt: null,
    });
    expect(cleanDryRoundPrices({ venues: [{
      venueId: "a",
      alcoholFree: { priceGbp: 4.9, measure: null },
      pint: { pence: 450, publisher: "Pint Prices", observedAt: "not-a-date" },
    }] })?.get("a")?.pint).toEqual({ pence: 450, publisher: "Pint Prices", observedAt: null });
    expect(cleanDryRoundPrices(null)).toBeNull();
    expect(cleanDryRoundPrices({ venues: [{ venueId: "a", alcoholFree: { priceGbp: -1 } }] })?.size).toBe(0);
    expect(cleanDryRoundPrices({ venues: [{ venueId: "a", alcoholFree: { priceGbp: 4, measure: "jug" } }] })?.size).toBe(0);
  });
});

const PRICES = new Map<string, DryRoundStopPrices>([
  ["a", {
    alcoholFree: { priceGbp: 4.9, drinkLabel: "Lucky Saint", measure: "bottle", publisher: "a.example", observedOn: "2026-09-21" },
    pint: { pence: 610, publisher: "Pint Prices", observedAt: "2026-10-02T12:00:00.000Z" },
  }],
  ["b", {
    alcoholFree: { priceGbp: 4.2, drinkLabel: "Becks Blue", measure: null, publisher: null, observedOn: null },
    pint: null,
  }],
]);

describe("the dry round under the stops", () => {
  it.each(["venue-aihlwx", "venue-7qifhm"])("shows %s prices under a historical stop identity", (priceId) => {
    const host = document.createElement("div");
    host.innerHTML = renderToStaticMarkup(createElement(PlanDryRoundLedger, {
      stops: [{ venueId: "venue-aihlwx", venueName: "Horniman" }],
      prices: new Map([[priceId, PRICES.get("a")!]]),
    }));
    expect(host.querySelector("li")?.textContent).toContain("Alcohol-free £4.90 Lucky Saint");
    expect(host.querySelector("li")?.textContent).toContain("Pint £6.10");
  });
});

let host: HTMLDivElement | null = null;
let root: Root | null = null;

afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = null;
  host?.remove();
  host = null;
  window.history.replaceState({}, "", "/");
  vi.unstubAllGlobals();
});
