/** @vitest-environment jsdom */
import { act, createElement, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/near",
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}));
const index = vi.hoisted(() => ({ rows: [] as unknown[], listed: [] as unknown[] }));
vi.mock("@/lib/venuesSlim", async (original) => ({
  ...(await original<object>()),
  loadSlimVenuesForCityResult: async () => ({ rows: index.rows, status: "ready" }),
  loadNearbyPricedVenues: async () => ({ rows: index.listed, status: "ready" }),
}));

import { GET } from "@/app/api/near-price-trust/route";
import { useLoggedBasePints } from "@/components/map/pubmap/useLoggedBasePints";
import { loadNearbyVenues } from "@/components/nearme/loadNearVenues";
import NearMeNow from "@/components/nearme/NearMeNow";
import RegionalPints from "@/components/nearme/RegionalPints";
import type { NearPriceTrustItem } from "@/lib/nearPriceTrustEvidence";
import { addPintDrop, __resetPintDrops } from "@/lib/pintDrops";
import { lookupCanonicalVenue } from "@/lib/venueIndex";

const PRICED = "venue-19vregq";
let host: HTMLDivElement;
let root: Root;
let loggedAnswer: (request: Request) => Promise<Response>;

beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.history.replaceState(null, "", "/near");
  localStorage.clear();
  const pin = await lookupCanonicalVenue(PRICED);
  if (pin.status !== "found") throw new Error("the test pub left the index");
  index.rows = [pin.slimVenue];
  loggedAnswer = GET;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const request = new Request(new URL(String(input), "http://localhost"));
    if (!request.url.includes("/api/near-price-trust")) return new Response(null, { status: 404 });
    return request.url.includes("logged") ? loggedAnswer(request) : GET(request);
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  const confirmedAt = new Date(Date.now() - 60_000).toISOString();
  for (const id of ["a", "b"]) {
    addPintDrop({
      id, venueId: PRICED, handle: `drinker-${id}`, drink: "Lager", priceGbp: 5.55, passedDownNote: "", era: "",
      provenance: "contributor", status: "visible", visibility: "public", createdAt: confirmedAt,
      confirmation: { confirmationId: "pair", confirmedAt, basis: "second_reporter", confirmingDropId: "b" },
    });
  }
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  __resetPintDrops();
  vi.unstubAllGlobals();
});

async function openNear() {
  const { lat, lng } = index.rows[0] as { lat: number; lng: number };
  await act(async () => root.render(createElement(NearMeNow, {
    initialPatchId: "", showPriceTrust: true, initialLocation: { lat, lng },
  })));
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(host.querySelector(".nmnSharePint")).not.toBeNull();
  });
  return host.querySelector(".nmnCardPriceValue")?.textContent;
}

it("shows and shares a price that two drinkers logged, as the map does", async () => {
  const answer = await GET(new Request("http://localhost/api/near-price-trust?logged=1"));
  expect(answer.headers.get("cache-control")).toContain("no-store");
  expect((await answer.json()).results).toMatchObject([{ venueId: PRICED, price: 5.55 }]);
  expect(await openNear()).toBe("£5.55");
});

it("adds a logged pub to the Nearby list, whose file holds only listed prices", async () => {
  const listed = { id: "venue-listed", name: "Listed", lat: 51.5, lng: -0.1, cheapestPrice: 4.9, cheapestPint: "London Pride" };
  index.listed = [listed];
  const { rows } = await loadNearbyVenues("london");
  expect(rows[0]).toBe(listed);
  expect(rows.slice(1)).toMatchObject([{ id: PRICED, cheapestPrice: 5.55 }]);
});

it("holds the pubs that only the UK layer has", async () => {
  const id = "venue-uk-w350053422";
  const createdAt = new Date(Date.now() - 60_000).toISOString();
  const confirmation = { confirmationId: "uk", confirmedAt: createdAt, basis: "second_reporter", confirmingDropId: "uk-b" } as const;
  for (const drop of ["uk-a", "uk-b"]) {
    addPintDrop({
      id: drop, venueId: id, handle: drop, drink: "Lager", priceGbp: 4.49, passedDownNote: "", era: "",
      provenance: "contributor", status: "visible", visibility: "public", createdAt, confirmation,
    });
  }
  const answer = await GET(new Request("http://localhost/api/near-price-trust?logged=1"));
  expect((await answer.json()).results).toContainEqual(expect.objectContaining({ venueId: id, price: 4.49, confirmed: true }));
});

it("reads the logged prices of the map once, and once more after a failed read", async () => {
  vi.useFakeTimers();
  try {
    const pint: NearPriceTrustItem = { venueId: "venue-uk-n1", price: 4.49, publisher: "x", observedAt: "2026-12-20T20:00:00.000Z" };
    let reads = 0;
    loggedAnswer = async () => ++reads === 1
      ? new Response(null, { status: 503 })
      : Response.json({ status: "ready", collectedAt: "2026-12-20", results: [pint] });
    const shown: unknown[] = [];
    function LoggedMap({ signals }: { signals: Parameters<typeof useLoggedBasePints>[1] }) {
      const pints = useLoggedBasePints(true, signals);
      useEffect(() => { shown.push(pints.get(pint.venueId)?.[0]?.price); }, [pints]);
      return null;
    }
    const show = async (accountPint?: { priceGbp: number; at: number }) => {
      const signals = new Map(accountPint ? [[pint.venueId, { hasPintDrops: false, latestContributorPrice: null, accountPint }]] : []);
      await act(async () => root.render(createElement(LoggedMap, { signals })));
      await act(async () => vi.advanceTimersByTimeAsync(5_000));
    };
    await show();
    await show();
    expect(shown).toEqual([undefined, 4.49]);
    await show({ priceGbp: 4.2, at: Date.parse("2026-12-21T20:00:00Z") });
    expect(shown.at(-1)).toBe(4.2);
  } finally {
    vi.useRealTimers();
  }
});

it("keeps the listed price when the logged prices cannot be read", async () => {
  loggedAnswer = async () => new Response(null, { status: 503 });
  expect(await openNear()).toBe("£4.19");
});

it("puts the logged price in the list of a chosen area", async () => {
  const { lat, lng } = index.rows[0] as { lat: number; lng: number };
  await act(async () => root.render(createElement(RegionalPints, {
    area: { cityId: "birmingham", slug: "centre", label: "Centre", centre: { lat, lng } },
  })));
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(host.querySelector(".nmnRegionalCard .nmnCardPrice")?.textContent).toContain("£5.55");
  });
});

it.each(["logged=0", "logged=", "logged=1&venueId=nonsense", "logged=1&logged=1"])("refuses ?%s", async (query) => {
  expect((await GET(new Request(`http://localhost/api/near-price-trust?${query}`))).status).toBe(400);
});
