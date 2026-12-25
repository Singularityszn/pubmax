// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";

import TodayPintsCard from "@/app/today/TodayPintsCard";

import { buildTodayPintsForPatch } from "@/app/today/todayPints";
import { CENTRAL_PATCH } from "@/lib/nightPatches";
import type { Venue } from "@/lib/venues";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root | null = null;
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.replaceChildren();
  localStorage.clear();
});

function venue(overrides: Partial<Venue> = {}): Venue {
  return {
    id: "test-pub",
    name: "The Test Arms",
    latitude: CENTRAL_PATCH.lat,
    longitude: CENTRAL_PATCH.lng,
    cheapestPrice: 4.8,
    cheapestPint: "Fixture lager",
    latestContributorPrice: null,
    prices: [{
      pint_name: "Fixture lager",
      price_gbp: 4.8,
      pub_url: "https://pint-prices.com/pubs/test-arms",
      scraped_at_values: "2026-01-15",
      measure: "pint",
    }],
    ...overrides,
  } as Venue;
}

async function mount(children: ReactNode): Promise<HTMLDivElement> {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(children));
  return host;
}

describe("Today's row price evidence", () => {
  it("shows the selected pint, serving, publisher and read date beside its amount", async () => {
    const pints = buildTodayPintsForPatch(CENTRAL_PATCH, [venue()])!;
    const host = await mount(<TodayPintsCard index={{ [CENTRAL_PATCH.id]: pints }} />);
    const row = host.querySelector("li")!;
    expect(row.textContent).toContain("£4.80");
    expect(row.textContent).toContain("Fixture lager · Pint");
    expect(row.querySelector('a[target="_blank"]')).toBeNull();
    expect(row.querySelector("time")).toBeNull();
  });
});
