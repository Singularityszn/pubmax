import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import recorded from "@/e2e/fixtures/soho-walk-route.json";
import type { PubComparisonResponse, PubComparisonResultVenue, PubComparisonWalk } from "@/lib/pubComparison";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/serverEnv", () => ({ assertServerEnv: () => {} }));
vi.mock("@/lib/supabase", async (original) => ({
  ...await original<typeof import("@/lib/supabase")>(), isSupabaseConfigured: () => false,
}));
// The recorded route starts at The Lyric. Use that public point in this test's
// meeting-point catalogue, without claiming it is a production landmark.
vi.mock("@/lib/landmarks", () => ({ landmarks: [
  { id: "recorded-soho-start", name: "Recorded Soho start", coordinates: [-0.134383, 51.5113] },
] }));
vi.mock("@/components/auth/authContext", () => ({ useAuth: () => ({
  user: null, handle: null, accountRevision: 0, providerAuthState: "signed-out",
}) }));
vi.mock("@/lib/analytics", () => ({ trackEvent: vi.fn() }));
vi.mock("@/lib/venueIndex", () => ({ lookupCanonicalVenue: async (id: string) => ({
  status: "found", canonicalId: id, slimVenue: {}, venue: {
    id, name: id === "venue-122cuu1" ? "The Queen's Head" : "The Devonshire",
    kind: "pub", borough: "Westminster", lat: id === "venue-122cuu1" ? 51.5108 : 51.5106,
    lng: id === "venue-122cuu1" ? -0.135402 : -0.135301,
  },
}) }));
vi.mock("@/lib/pintPriceLandingDataset.server", () => ({ loadPintPriceLandingVenuesOrThrow: async () => [
  { id: "venue-122cuu1", name: "The Queen's Head", kind: "pub", address: "15 Denman Street", prices: [
    { pint_name: "Guinness", measure: "pint", price_gbp: 7, pub_url: "https://example.org/queen", scraped_at_values: "2026-10-26" },
  ] },
  { id: "venue-s2ppfm", name: "The Devonshire", kind: "pub", address: "17 Denman Street", prices: [
    { pint_name: "Guinness", measure: "pint", price_gbp: 5, pub_url: "https://example.org/devonshire", scraped_at_values: "2026-10-26" },
  ] },
] }));
vi.mock("@/lib/ukPriceBundle.server", () => ({ ukPriceBundleRowsByVenue: async () => ({ status: "ready", byVenue: new Map() }) }));

import { POST } from "@/app/api/pub-comparison/route";
import PubComparisonResults from "@/components/tools/PubComparisonResults";
import { __resetPintDrops } from "@/lib/pintDrops";
import { __resetWalkRouteStore } from "@/lib/walkRouteStore";
import { __resetOrsBudget } from "@/lib/walkRouteBudget";

function comparisonVenue({
  id, name, totalPence, knownSubtotalPence = totalPence ?? 0,
  walk = { status: "not-requested", minutes: null, method: null, timing: null },
}: {
  id: string;
  name: string;
  totalPence: number | null;
  knownSubtotalPence?: number;
  walk?: PubComparisonWalk;
}): PubComparisonResultVenue {
  const items: PubComparisonResultVenue["items"] = [];
  if (totalPence !== null || knownSubtotalPence > 0) items.push({
    requested: { category: "beer", drinkLabel: "Guinness", serving: "pint", quantity: 4 },
    status: "matched", evidence: null, reason: null,
    lineTotalPence: totalPence ?? knownSubtotalPence,
  });
  if (totalPence === null) items.push({
    requested: { category: "beer", drinkLabel: "Camden Hells", serving: "pint", quantity: 1 },
    status: "missing", evidence: null, reason: "This drink is not recorded for this pub.", lineTotalPence: null,
  });
  return {
    id, name, address: null, borough: "Camden", items, knownSubtotalPence, totalPence, walk,
    mapHref: `/map?venueId=${id}`,
  };
}

function comparisonResult(venues: PubComparisonResultVenue[], meetingPoint: PubComparisonResponse["meetingPoint"] = null): PubComparisonResponse {
  return {
    status: "ready", venues, meetingPoint,
    completeVenueCount: venues.filter((venue) => venue.totalPence !== null).length,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-10-28T12:00:00Z"));
  vi.stubEnv("ORS_API_KEY", "recorded-response-only");
  __resetPintDrops();
  __resetWalkRouteStore();
  __resetOrsBudget();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
  __resetWalkRouteStore();
  __resetOrsBudget();
});

it("renders recorded routed walks and the price-versus-walk difference, then reuses the cache", async () => {
  // Oracle: the recorded response's legs measure 119 m and 37 m. At the
  // documented 4.8 km/h pace these round to 1 minute and 2 minutes cumulative.
  // Test prices are £7 and £5 for one pint. A straight-line shortcut, missing
  // route, provider-duration substitution, or reversed saving fails this test.
  const network = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input) !== "https://api.heigit.org/openrouteservice/v2/directions/foot-walking/geojson") {
      return new Response(null, { status: 410 });
    }
    const { coordinates } = JSON.parse(String(init?.body));
    expect(coordinates[0]).toEqual([-0.134383, 51.5113]);
    expect([[-0.135402, 51.5108], [-0.135301, 51.5106]]).toContainEqual(coordinates[1]);
    const full = recorded.line.features[0]!.geometry.coordinates;
    const geometry = coordinates[1][1] === 51.5108 ? full.slice(0, 11) : full;
    // Replay the recorded LineString through the real provider decoder. The
    // summary is deliberately incompatible with the shared walking pace.
    return Response.json({ type: "FeatureCollection", features: [{ type: "Feature",
      geometry: { type: "LineString", coordinates: geometry }, properties: { summary: { duration: 7200 } },
    }] });
  });
  vi.stubGlobal("fetch", network);
  const compare = () => POST(new Request("http://localhost/api/pub-comparison", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({
      venueIds: ["venue-122cuu1", "venue-s2ppfm"], meetingPointId: "recorded-soho-start",
      order: [{ category: "beer", drinkLabel: "Guinness", serving: "pint", quantity: 1 }],
    }),
  }));
  const response = await compare();
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  const result = await response.json() as PubComparisonResponse;
  expect(result.completeVenueCount).toBe(2);
  expect(result.venues.map(({ totalPence, walk }) => ({ totalPence, walk }))).toEqual([
    { totalPence: 700, walk: { status: "routed", minutes: 1, method: "ors", timing: "shared-walking-pace" } },
    { totalPence: 500, walk: { status: "routed", minutes: 2, method: "ors", timing: "shared-walking-pace" } },
  ]);
  const html = renderToStaticMarkup(createElement(PubComparisonResults, { result }));
  expect(html).toContain("Lowest complete total");
  expect(html).toContain("£5.00");
  expect(html).toContain("Your round costs £2.00 less at The Devonshire, 17 Denman Street than at your starting pub, The Queen&#x27;s Head, 15 Denman Street.");
  expect(html).toContain("1 minute on a walking route.");
  expect(html).toContain("2 minutes on a walking route.");
  expect(html).toContain("This walk takes 1 minute longer than the walk to The Queen&#x27;s Head, 15 Denman Street.");
  expect(html).not.toContain("less, and");
  expect(html).not.toContain("walking comparison is unavailable");
  expect(network).toHaveBeenCalledTimes(2);

  vi.stubEnv("ORS_API_KEY", "");
  network.mockRejectedValue(new Error("A cached comparison must not use the provider"));
  const cached = await compare();
  expect(cached.status).toBe(200);
  expect(await cached.json()).toEqual(result);
  expect(network).toHaveBeenCalledTimes(2);
});

it("shows exact round differences against the starting pub and every other complete option", () => {
  const result = comparisonResult([
    comparisonVenue({ id: "elephants", name: "The Elephants Head", totalPence: 2460, walk: { status: "routed", minutes: 1, method: "ors", timing: "shared-walking-pace" } }),
    comparisonVenue({ id: "ice-wharf", name: "The Ice Wharf", totalPence: 2028, walk: { status: "routed", minutes: 3, method: "ors", timing: "shared-walking-pace" } }),
    comparisonVenue({ id: "abbey", name: "The Abbey Tavern", totalPence: 2680, walk: { status: "routed", minutes: 5, method: "ors", timing: "shared-walking-pace" } }),
  ], { id: "kings-cross", name: "King's Cross" });

  const html = renderToStaticMarkup(createElement(PubComparisonResults, { result }));

  expect(html).toContain("£20.28");
  expect(html).toContain("The Ice Wharf, Camden");
  expect(html).toContain("Your round costs £4.32 less at The Ice Wharf, Camden than at your starting pub, The Elephants Head, Camden.");
  expect(html).toContain("£6.52 more than the lowest complete total at The Ice Wharf, Camden.");
  expect(html).toContain("This walk takes 2 minutes longer than the walk to The Elephants Head, Camden.");
  expect(html).not.toContain("£4.32 less, and 2 minutes more walking");
});

it("keeps every drink line visible in a complete mixed order", () => {
  const start = comparisonVenue({ id: "start", name: "Starting pub", totalPence: 2600 });
  start.items = [
    { requested: { category: "beer", drinkLabel: "Guinness", serving: "pint", quantity: 2 }, status: "matched", evidence: null, reason: null, lineTotalPence: 1200 },
    { requested: { category: "beer", drinkLabel: "Camden Hells", serving: "pint", quantity: 2 }, status: "matched", evidence: null, reason: null, lineTotalPence: 1400 },
  ];
  const cheaper = comparisonVenue({ id: "cheaper", name: "Cheaper pub", totalPence: 2200 });
  cheaper.items = [
    { requested: { category: "beer", drinkLabel: "Guinness", serving: "pint", quantity: 2 }, status: "matched", evidence: null, reason: null, lineTotalPence: 1000 },
    { requested: { category: "beer", drinkLabel: "Camden Hells", serving: "pint", quantity: 2 }, status: "matched", evidence: null, reason: null, lineTotalPence: 1200 },
  ];
  const html = renderToStaticMarkup(createElement(PubComparisonResults, { result: comparisonResult([start, cheaper]) }));

  expect(html).toContain("Order total £22.00");
  expect(html).toContain("2 × Guinness, pint: £10.00");
  expect(html).toContain("2 × Camden Hells, pint: £12.00");
  expect(html).toContain("Your round costs £4.00 less at Cheaper pub, Camden than at your starting pub, Starting pub, Camden.");
});

it("does not compare an incomplete starting pub or call an empty subtotal a total", () => {
  const result = comparisonResult([
    comparisonVenue({ id: "start", name: "Starting pub", totalPence: null, knownSubtotalPence: 1230 }),
    comparisonVenue({ id: "complete", name: "Complete pub", totalPence: 2000 }),
    comparisonVenue({ id: "other", name: "Other pub", totalPence: 2500 }),
  ]);

  const html = renderToStaticMarkup(createElement(PubComparisonResults, { result }));

  expect(html).toContain("Known subtotal £12.30. Order incomplete.");
  expect(html).toContain("The starting pub has an incomplete order, so there is no saving to compare against it.");
  expect(html).toContain("£5.00 more than the lowest complete total at Complete pub, Camden.");
  expect(html).not.toContain("Your round costs");
  expect(html).not.toContain("Known subtotal £0.00");
});

it("labels one complete total without claiming a saving", () => {
  const result = comparisonResult([
    comparisonVenue({ id: "complete", name: "Complete pub", totalPence: 2000 }),
    comparisonVenue({ id: "missing", name: "Missing pub", totalPence: null }),
  ]);

  const html = renderToStaticMarkup(createElement(PubComparisonResults, { result }));

  expect(html).toContain("Only one pub has prices for your full order. No saving can be compared between pubs.");
  expect(html).toContain("£20.00");
  expect(html).not.toContain("Lowest complete total");
  expect(html).not.toContain("more than the lowest complete total");
});

it("shows tied low totals and keeps partial prices out of the comparison", () => {
  const result = comparisonResult([
    comparisonVenue({ id: "start", name: "Starting pub", totalPence: 1000 }),
    comparisonVenue({ id: "tie", name: "Tied pub", totalPence: 1000 }),
    comparisonVenue({ id: "higher", name: "Higher pub", totalPence: 1500 }),
  ]);

  const html = renderToStaticMarkup(createElement(PubComparisonResults, { result }));

  expect(html).toContain("The lowest total is tied at £10.00 between Starting pub, Camden and Tied pub, Camden.");
  expect(html).toContain("Your starting pub ties for the lowest total.");
  expect(html).toContain("£5.00 more than the lowest complete total shared by Starting pub, Camden and Tied pub, Camden.");
});

it("shows no complete total when every venue has a missing item", () => {
  const result = comparisonResult([
    comparisonVenue({ id: "one", name: "Pub one", totalPence: null }),
    comparisonVenue({ id: "two", name: "Pub two", totalPence: null }),
  ]);

  const html = renderToStaticMarkup(createElement(PubComparisonResults, { result }));

  expect(html).toContain("No pub has prices for your full order. There is no complete total to compare.");
  expect(html).not.toContain("Lowest complete total");
  expect(html).not.toContain("Known subtotal £0.00");
  expect(html).not.toContain("£0.00 less");
});
