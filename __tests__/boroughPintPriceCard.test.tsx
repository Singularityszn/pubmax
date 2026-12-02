// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import BoroughPintPriceCard from "@/components/borough/BoroughPintPriceCard";
import { listBoroughs } from "@/lib/boroughs";
import { clearSurfaceCache } from "@/lib/surfaceDataCache";
import type { Venue } from "@/lib/venues";
import { trimCityArea } from "@/lib/citymcp/area";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let root: Root | null = null;
let asOf: string | null;

beforeEach(() => {
  clearSurfaceCache();
  asOf = "2026-10-02T10:00:00Z";
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(trimCityArea("Westminster", {
    pint: { asOf, value: { borough: "Westminster", averagePriceGbp: 6.2 } },
  })), { status: 200, headers: { "Content-Type": "application/json" } })));
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  clearSurfaceCache();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function cheapest() {
  return listBoroughs([{
    id: "selected-arms", name: "The Selected Arms", primaryBorough: "Westminster",
    cheapestPrice: 3.5, cheapestPint: "Selected lager", prices: [{
      pint_name: "Selected lager", price_gbp: 3.5, measure: "pint",
      pub_url: "https://first.example/menu", scraped_at_values: "2026-01-12",
    }],
  } as Venue])[0]!.cheapestPint;
}

async function mount(ourCheapestPint = cheapest()) {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(<BoroughPintPriceCard boroughName="Westminster" ourCheapestPint={ourCheapestPint} />));
  return host;
}

describe("borough price comparisons", () => {
  it("keeps the average and cheapest pub without price attribution", async () => {
    const host = await mount();
    expect(host.textContent).toContain("Average pint in Westminster: £6.20");
    const local = host.querySelector(".boroughPintChipCompare")!;
    expect(local.textContent).toContain("£3.50");
    expect(local.textContent).toContain("The Selected Arms");
    expect(local.textContent).toContain("Selected lager · Pint");
    expect(host.querySelector("a, time")).toBeNull();
    expect(host.textContent).not.toContain("CityMCP");
  });

  it.each([null, "2026-10-02", "bad-date"])("does not disclose the upstream date %s", async (value) => {
    asOf = value;
    const host = await mount(null);
    expect(host.textContent).toContain("Average pint in Westminster: £6.20");
    expect(host.querySelector("time")).toBeNull();
    expect(host.querySelector(".boroughPintChipCompare")).toBeNull();
  });
});
