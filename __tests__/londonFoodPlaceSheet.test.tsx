// @vitest-environment jsdom

// The counter's sheet and the Lucia McDonald's list, from the reader's side:
// the sheet posts a Coke Zero or Diet Coke price through the shared write hook
// with the subtype the route asks for, and the list prints a counter's figure
// in a neutral badge (never a pint band), a one-voice report in words, and a
// failed read as a failed read.

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/components/identity/ContributionGateDialog", () => ({
  useContributionGate: () => ({
    requestContribution: async (action: (auth: { accessToken: string }) => unknown) => {
      await action({ accessToken: "test-access-token" });
    },
    contributionGateDialog: null,
  }),
}));
vi.mock("@/lib/analytics", () => ({ trackEvent: vi.fn() }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: unknown }) =>
    createElement("a", { href, ...rest }, children as never),
}));

import { attachBill } from "./helpers/oneTapBill";

import LuciaMcDonaldsSection from "@/components/drinks/LuciaMcDonaldsSection";
import LondonFoodPlaceSheet from "@/components/map/LondonFoodPlaceSheet";
import type { CommunityPricesState } from "@/components/map/useCommunityPrices";
import type { LondonFoodPlace, LuciaMcDonaldsRow } from "@/lib/londonFoodPlaces";

const place: LondonFoodPlace = {
  id: "venue-osm-n971874127",
  name: "McDonald's",
  address: "70 - 71, Victoria Road, Surbiton, KT6 4NR",
  lat: 51.39239,
  lng: -0.3059,
  kind: "food",
  borough: "Kingston upon Thames",
};

const submit = vi.fn();
const loadVenue = vi.fn();

function communityPrices(): CommunityPricesState {
  return {
    byVenueId: new Map(),
    signalsByVenueId: new Map(),
    freshestByVenueId: new Map(),
    venuePriceStatus: new Map([[place.id, "ready"]]),
    loadVenue,
    submit,
    submitVenueSignal: vi.fn(),
    submitting: false,
    reportPrice: vi.fn(),
    reportedIds: new Set<string>(),
  } as unknown as CommunityPricesState;
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean })
    .IS_REACT_ACT_ENVIRONMENT = true;
  submit.mockReset();
  loadVenue.mockReset();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

describe("the London counter's sheet", () => {
  it.each([false, true])("logs a Coke Zero or Diet Coke with optional bill=%s", async (withBill) => {
    submit.mockResolvedValue({
      ok: true,
      attribution: { status: "credited", handle: "lucia_goat" },
      price: null,
    });
    await act(async () => {
      root.render(createElement(LondonFoodPlaceSheet, { place, communityPrices: communityPrices() }));
    });
    expect(loadVenue).toHaveBeenCalledWith(place.id);
    expect(container.textContent).toContain("Nobody has logged a Coke Zero or Diet Coke price here yet.");

    const input = container.querySelector<HTMLInputElement>("input.vpsubInput");
    if (!input) throw new Error("price field did not render");
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(input, "1.79");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    if (withBill) await attachBill(container);
    const logButton = container.querySelector<HTMLButtonElement>(".vpsubLog");
    if (!logButton) throw new Error("Log it did not render");
    await act(async () => {
      logButton.click();
      await Promise.resolve();
    });

    expect(submit).toHaveBeenCalledWith(
      expect.objectContaining({
        venueId: place.id,
        drinkCategory: "soft-drink",
        drinkSubtype: "soft-drink-lucia-special",
        priceGbp: "1.79",
        receiptPhoto: withBill ? expect.any(File) : null,
      }),
      { accessToken: "test-access-token" },
    );
    expect(container.textContent).toContain("Logged. A second drinker can confirm it.");
  });

  it("names a failed read as one, never as an empty counter", async () => {
    const state = communityPrices();
    (state.venuePriceStatus as Map<string, string>).set(place.id, "degraded");
    await act(async () => {
      root.render(createElement(LondonFoodPlaceSheet, { place, communityPrices: state }));
    });
    expect(container.textContent).toContain("We could not check the prices logged here just now.");
    expect(container.textContent).not.toContain("Nobody has logged");
  });
});

describe("the Lucia McDonald's list", () => {
  const NOW = Date.now();
  const rows: LuciaMcDonaldsRow[] = [
    {
      venueId: "venue-osm-a",
      name: "McDonald's",
      address: "1 High Street",
      borough: "Camden",
      standing: { kind: "agreed", priceGbp: 1.79, submittedAt: NOW, corroborations: 2 },
    },
    {
      venueId: "venue-osm-b",
      name: "McDonald's",
      address: "2 High Street",
      borough: "Brent",
      standing: { kind: "logged-once", priceGbp: 1.99, submittedAt: NOW },
    },
    {
      venueId: "venue-osm-c",
      name: "McDonald's",
      address: "3 High Street",
      borough: "Ealing",
      standing: { kind: "none" },
    },
  ];

  it("prints an agreed figure in a neutral badge, and a lone report in words", async () => {
    await act(async () => {
      root.render(createElement(LuciaMcDonaldsSection, { section: { status: "ready", rows } }));
    });
    const items = [...container.querySelectorAll("li")];
    expect(items).toHaveLength(3);
    const badge = items[0]?.querySelector(".priceBadge");
    expect(badge?.textContent).toBe("£1.79");
    expect(badge?.className).not.toMatch(/priceBand-/);
    expect(items[1]?.querySelector(".priceBadge")).toBeNull();
    expect(items[1]?.textContent).toContain("One report: £1.99");
    expect(items[2]?.textContent).toContain("No price yet, add one");
    const door = items[2]?.querySelector("a[href*='log=1']");
    expect(door?.getAttribute("href")).toBe(
      "/map?drink=soft-drink&sub=soft-drink-lucia-special&sel=venue-osm-c&log=1",
    );
    expect(container.textContent).not.toMatch(/[!—]/);
  });

  it("pages all 38 counters in groups of 24 and returns readers to the results", async () => {
    const counters = Array.from({ length: 38 }, (_, index) => ({
      ...rows[index % rows.length]!,
      venueId: `counter-${index + 1}`,
      name: `Counter ${index + 1}`,
    }));
    await act(async () => {
      root.render(createElement(LuciaMcDonaldsSection, { section: { status: "ready", rows: counters } }));
    });
    const list = container.querySelector("ol")!;
    const scrollIntoView = vi.fn();
    Object.defineProperty(list, "scrollIntoView", { value: scrollIntoView });
    expect(list.querySelectorAll("li")).toHaveLength(24);
    expect(list.textContent).not.toContain("Counter 25");
    expect(container.textContent).toContain("38 London McDonald’s on our map");
    const next = Array.from(container.querySelectorAll("button")).find((button) => button.textContent === "Next")!;
    next.focus();
    await act(async () => next.click());
    expect(list.querySelectorAll("li")).toHaveLength(14);
    expect(list.start).toBe(25);
    expect(list.querySelector("a")?.textContent).toBe("Counter 25");
    expect(list.textContent).toContain("Counter 38");
    expect(list.textContent).not.toContain("Counter 24");
    expect(document.activeElement).toBe(list);
    expect(scrollIntoView).toHaveBeenCalledWith({ block: "start" });
    const previous = Array.from(container.querySelectorAll("button")).find((button) => button.textContent === "Previous")!;
    previous.focus();
    scrollIntoView.mockClear();
    await act(async () => previous.click());
    expect(list.querySelectorAll("li")).toHaveLength(24);
    expect(list.start).toBe(1);
    expect(list.querySelector("a")?.textContent).toBe("Counter 1");
    expect(document.activeElement).toBe(list);
    expect(scrollIntoView).toHaveBeenCalledWith({ block: "start" });
  });

  it("says a failed read failed", async () => {
    await act(async () => {
      root.render(
        createElement(LuciaMcDonaldsSection, {
          section: { status: "degraded", rows: rows.map((row) => ({ ...row, standing: { kind: "none" as const } })) },
        }),
      );
    });
    expect(container.textContent).toContain("We could not check the prices logged here just now.");
    // A failed or partial read claims no absence, in the lede or on a row.
    expect(container.textContent).not.toContain("none yet");
    expect(container.textContent).not.toContain("No price yet");
    expect(container.textContent).toContain("Add a price");
  });

  it("claims no absence on a partial read either", async () => {
    await act(async () => {
      root.render(createElement(LuciaMcDonaldsSection, { section: { status: "partial", rows } }));
    });
    expect(container.textContent).toContain("Some logged prices may be missing from this list.");
    expect(container.textContent).not.toMatch(/none yet|No price yet|with a price two drinkers agree on/);
    expect(container.querySelector(".priceBadge")?.textContent).toBe("£1.79");
  });
});
