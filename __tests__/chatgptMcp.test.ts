import { afterEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createNightArchitectServer, type NightArchitectData, type PublicPub } from "@/lib/chatgpt/server";
import { generatePublicEvening } from "@/lib/chatgpt/generation.server";
import { publicPubDetails } from "@/lib/chatgpt/data.server";
import { loadRecentCityPintsOrNull } from "@/lib/cheapestHunt.server";
import { CRAWL_LIMITS } from "@/lib/crawlCostCalculator";
import { readSpoonsValue } from "@/lib/spoonsValue.server";

const venue = {
  id: "venue-test", name: "The Test Arms", area: "Camden",
  latitude: 51.54, longitude: -0.14,
  href: "https://pubmaxxing.com/pubs/venue-test", prices: [], history: [],
};
const connections: Array<{ close(): Promise<void> }> = [];
afterEach(async () => {
  vi.useRealTimers();
  await Promise.all(connections.splice(0).map((connection) => connection.close()));
});

function useMenuDate() {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-19T12:00:00Z") });
}

async function connect(overrides: Partial<NightArchitectData> & { detail?: typeof publicPubDetails } = {}) {
  const { detail = async (id: string) => id === venue.id ? venue : null, ...data } = overrides;
  const server = createNightArchitectServer({
    search: async () => [venue],
    details: (ids, history, view) => Promise.all(ids.map((id) => detail(id, history, view))),
    generate: async () => ({ grounded: true, stops: [], planningConfidence: null }),
    ...data,
  }, "<html>Map</html>");
  const client = new Client({ name: "pubmaxx-test", version: "1" });
  const [host, service] = InMemoryTransport.createLinkedPair();
  await server.connect(service);
  await client.connect(host);
  connections.push(client, server);
  return client;
}

describe("Night Architect MCP public tools", () => {
  it("discovers bounded anonymous tools and returns a map-backed search result", async () => {
    const client = await connect();
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name)).toEqual([
      "pubmaxx_search_venues", "pubmaxx_venue_details", "pubmaxx_plan_evening", "pubmaxx_replace_stop",
      "find_cheap_pints", "find_cheap_drinks", "pub_prices", "pub_details", "plan_crawl",
      "crawl_cost", "crawl_routes", "pint_index", "drink_index", "nearby_stations", "search", "fetch",
    ]);
    const cost = tools.find(tool => tool.name === "crawl_cost")!;
    for (const [field, { min, max }] of Object.entries(CRAWL_LIMITS)) {
      const parameter = field === "drinksPerStop" ? "rounds" : field;
      expect(cost.inputSchema.properties?.[parameter]).toMatchObject({ type: "integer", minimum: min, maximum: max });
    }
    const result = await client.callTool({ name: "pubmaxx_search_venues", arguments: { query: "Camden" } });
    expect(result.isError).not.toBe(true);
    expect(result.structuredContent).toMatchObject({ area: "Camden", venues: [venue] });
    const resources = await client.listResources();
    const resource = await client.readResource({ uri: resources.resources[0]!.uri });
    expect(resource.contents[0]).toMatchObject({
      mimeType: "text/html;profile=mcp-app", text: "<html>Map</html>",
      _meta: { ui: { domain: "https://pubmaxxing.com", csp: { connectDomains: [], resourceDomains: [] } } },
    });
  });
});

it("rejects unexpected account fields and unknown pubs without exposing internals", async () => {
  const client = await connect();
  const invalid = await client.callTool({ name: "pubmaxx_search_venues", arguments: { query: "Camden", accountId: "private" } });
  expect(invalid.isError).toBe(true);
  const missing = await client.callTool({ name: "pubmaxx_venue_details", arguments: { venueId: "venue-missing" } });
  expect(missing).toMatchObject({ isError: true });
  expect(JSON.stringify(missing)).toContain("unavailable");
  const failedClient = await connect({ search: async () => { throw new Error("secret provider detail"); } });
  const failure = await failedClient.callTool({ name: "pubmaxx_search_venues", arguments: { query: "Camden" } });
  expect(JSON.stringify(failure)).not.toContain("secret provider detail");
});

const pubs = [
  { ...venue, id: "venue-one", prices: [{ drink: "Lager", priceGbp: 5, observedAt: "2026-10-01", status: "recorded" as const, publisher: null }] },
  { ...venue, id: "venue-two", longitude: -0.141 },
  { ...venue, id: "venue-three", longitude: -0.142 },
  { ...venue, id: "venue-four", longitude: -0.143, prices: [{ drink: "Lager", priceGbp: 7, observedAt: null, status: "estimate" as const, publisher: null }] },
];
async function planner() {
  return connect({
    detail: async (id) => pubs.find((pub) => pub.id === id) ?? null,
    generate: async () => ({ grounded: true, stops: [
      { venueId: "venue-one", estimatedPintPricePence: 500 },
      { venueId: "venue-two", estimatedPintPricePence: null },
      { venueId: "venue-three", estimatedPintPricePence: null },
    ], planningConfidence: { warnings: ["Opening times need checking."] } }),
  });
}
it.each([
  "adults excluding 16-year-olds but with a 17-year-old", "someone under 18", "adults without teenagers but with our 12-year-old", "children and no 16-year-olds",
  "a walk with teenagers", "minors", "we are under 18", "our daughter is 16", "our under-18s", "my 16-year-old", "a group aged 15", "I’m 17", "two adults and children",
  "a minor visiting London", "my son aged 16", "my 17yo son", "one of us is 16", "no teenagers but our daughter is 12",
  "I’m 17 visiting London", "we are all under 18", "my brother is 16",
  "we are both 17", "we are aged 17", "our daughter, 16, is joining us", "no 16-year-olds but with a 17-year-old",
  "my daughter, 16 years old", "no 15, 16 or 17-year-olds but our son is 12",
  "my son who is 16", "our daughter who’s 17", "my sister (aged 16)", "my daughter (16)", "my son who is aged 16",
  "my son, who is 16, isn’t coming but my nephew (15) is",
  "my son aged 16 stops for lunch", "my daughter is 16, free entry please",
])("keeps a walk for %s alcohol-free even if the planner omits its drink context", async (audience) => {
  const caller = new Request("http://localhost/api/mcp");
  let context;
  const client = await connect({
    detail: async (id) => pubs.find((pub) => pub.id === id) ?? null,
    generate: (input) => generatePublicEvening(input, caller, async (request) => {
      context = (await request.json()).context;
      return Response.json({ grounded: true, stops: pubs.slice(0, 3).map(({ id }) => ({ venueId: id })) });
    }),
  });
  const result = await client.callTool({ name: "pubmaxx_plan_evening", arguments: {
    request: `Plan a three-stop walk for ${audience} in Camden, London`,
  } });
  expect(context).toMatchObject({ zeroProof: true, drinkCategory: null });
  expect(result.structuredContent).toMatchObject({
    zeroProof: true, drinkCategory: null, budget: { knownPence: 0, missingPrices: 3, priceBasis: "selected-drink" },
    venues: pubs.slice(0, 3).map(() => ({ prices: [] })),
    stopEvidence: pubs.slice(0, 3).map(() => ({ pintPrice: null, priceEvidence: null })),
    warnings: expect.arrayContaining([expect.stringMatching(/admit.*under 18/i)]),
  });
});

it.each([
  "under £18 for a group of 16", "beer under 18% ABV", "pubs under 18 years old", "under 18 minutes apart",
  "a 16-year-old pub", "a pub that is 17 years old", "we are 16 adults", "my 18-year-old", "coffee", "a minor detour", "a kids-free evening",
  "adults only, no 16-year-olds", "beer without anyone under 18", "adults excluding people aged 17",
  "adults only, no teenagers", "a night without the kids", "no under-18s", "under 18.50 per round",
  "we are 5 visiting London", "my friend, 3 pubs and real ale", "my friend, 12-year-old whisky and real ale",
  "adults only, no 16 or 17-year-olds", "adults only, no 16-year-olds or 17-year-olds",
  "adults only, no 15, 16 or 17-year-olds", "without 15-year-olds, 16-year-olds, or 17-year-olds",
  "adults without my son who is 16", "my friend who is 16 minutes late", "my daughter (18)",
  "my son, who is 16, isn’t coming", "my daughter (16) is not coming", "adults without my daughter (age 16)",
  "my friend who is 2 stops away",
])("keeps the original drink request for %s", async (detail) => {
  const caller = new Request("http://localhost/api/mcp");
  const request = `A Camden walk for ${detail}`;
  const result = await generatePublicEvening({ request, includeHistory: false }, caller,
    async (input) => Response.json(await input.json()));
  expect(result.query).toBe(request);
  expect(result.context).toEqual({ stopCount: 3 });
});

it("retains evidence gaps and never promises the full bill from a partial price total", async () => {
  const client = await planner();
  const result = await client.callTool({ name: "pubmaxx_plan_evening", arguments: { request: "Three pubs in Camden" } });
  expect(result.isError).not.toBe(true);
  expect(result.structuredContent).toMatchObject({
    venueIds: ["venue-one", "venue-two", "venue-three"],
    budget: { knownPence: 500, missingPrices: 2, limitPence: null, guaranteed: false },
    walking: { basis: "straight-line", withinLimitConfirmed: false },
    warnings: expect.arrayContaining(["Opening times need checking."]),
  });
});
it("replaces a stop using public records and recalculates the estimate without retaining old constraints", async () => {
  const client = await planner();
  const result = await client.callTool({ name: "pubmaxx_replace_stop", arguments: {
    venueIds: ["venue-one", "venue-two", "venue-three"], position: 2, replacementVenueId: "venue-four", drinkCategory: null, zeroProof: false,
  } });
  expect(result.isError).not.toBe(true);
  expect(result.structuredContent).toMatchObject({
    venueIds: ["venue-one", "venue-four", "venue-three"], routeChanged: true,
    budget: { knownPence: 1200, missingPrices: 1, guaranteed: false }, planningConfidence: null, stopEvidence: null,
    warnings: expect.arrayContaining(["The route changed. Opening hours, access and other preferences need checking again."]),
  });
  const duplicate = await client.callTool({ name: "pubmaxx_replace_stop", arguments: {
    venueIds: ["venue-one", "venue-two", "venue-three"], position: 2, replacementVenueId: "venue-one", drinkCategory: null, zeroProof: false,
  } });
  expect(duplicate.isError).toBe(true);
});
it("refuses known over-budget prices and routes beyond the walking limit", async () => {
  const client = await planner();
  const overBudget = await client.callTool({ name: "pubmaxx_replace_stop", arguments: {
    venueIds: ["venue-one", "venue-two", "venue-three"], position: 2, replacementVenueId: "venue-four", drinkCategory: null, zeroProof: false, budgetPence: 500,
  } });
  expect(overBudget.isError).toBe(true);
  const far = { ...pubs[2]!, latitude: 51.65 };
  const distant = await connect({ detail: async (id) => id === far.id ? far : pubs.find((pub) => pub.id === id) ?? null });
  const overWalk = await distant.callTool({ name: "pubmaxx_replace_stop", arguments: {
    venueIds: ["venue-one", "venue-two", "venue-three"], position: 2, replacementVenueId: "venue-four", drinkCategory: null, zeroProof: false, maxWalkingMinutes: 1,
  } });
  expect(overWalk.isError).toBe(true);
});
it("refuses unsupported generator results rather than filling gaps with invented stops", async () => {
  const client = await connect();
  const result = await client.callTool({ name: "pubmaxx_plan_evening", arguments: { request: "Three pubs in Camden" } });
  expect(result.isError).toBe(true);
});

it("enforces the planner's street walking time when it exceeds the straight-line estimate", async () => {
  const client = await connect({
    detail: async (id) => pubs.find((pub) => pub.id === id) ?? null,
    generate: async () => ({ grounded: true, stops: pubs.slice(0, 3).map((pub) => ({ venueId: pub.id, estimatedPintPricePence: 500 })), routeTotals: { estimatedWalkingMinutes: 20, distanceBasis: "street" } }),
  });
  const result = await client.callTool({ name: "pubmaxx_plan_evening", arguments: { request: "Camden pubs", maxWalkingMinutes: 15 } });
  expect(result.isError).toBe(true);
});
it.each([
  { drinkCategory: "soft-drink", zeroProof: true },
  { drinkCategory: "beer", zeroProof: false, drinkServing: "half" },
])("preserves the original drink and serving when replacing a stop in a $drinkCategory route", async (drink) => {
  const client = await planner();
  const result = await client.callTool({ name: "pubmaxx_replace_stop", arguments: {
    venueIds: ["venue-one", "venue-two", "venue-three"], position: 2, replacementVenueId: "venue-four",
    ...drink,
  } });
  expect(result.isError).not.toBe(true);
  expect(result.structuredContent).toMatchObject({
    budget: { knownPence: 0, missingPrices: 3 }, ...drink,
    venues: [1, 2, 3].map(() => ({ prices: [] })),
  });
});

const replacement = {
  venueIds: ["venue-one", "venue-two", "venue-three"], position: 2,
  replacementVenueId: "venue-four", drinkCategory: "beer", zeroProof: false, budgetPence: 2000,
};
it.each(["unattributed", "missing", "modelled", "selected-drink"])("refuses a replacement ceiling with %s evidence", async (kind) => {
  const client = await connect({ detail: async (id) => ({
    ...venue, id,
    prices: kind === "missing" ? [] : [{
      drink: "Lager", priceGbp: 5,
      observedAt: new Date().toISOString(),
      status: "estimate", ...(kind === "modelled" ? { basis: "regional model" } : {}),
      publisher: kind === "unattributed" ? null : { label: "Menu", url: "https://pub.example/menu" },
    }],
  }) });
  const result = await client.callTool({ name: "pubmaxx_replace_stop", arguments: {
    ...replacement, ...(kind === "selected-drink" ? { drinkCategory: "wine" } : {}),
  } });
  expect(result.isError).toBe(true);
  expect(result.structuredContent).toMatchObject({ error: { code: "PRICE_EVIDENCE_MISSING", retryable: false } });
});
it.each(["undated", "stale", "future"])("counts a %s attributable price toward a replacement ceiling", async (kind) => {
  const client = await connect({ detail: async (id) => ({
    ...venue, id,
    prices: [{
      drink: "Lager", priceGbp: 5,
      observedAt: kind === "undated" ? null : kind === "stale" ? "2020-01-01T12:00:00Z" : "2099-01-01T12:00:00Z",
      status: "recorded", publisher: { label: "Menu", url: "https://pub.example/menu" },
    }],
  }) });
  const result = await client.callTool({ name: "pubmaxx_replace_stop", arguments: replacement });
  expect(result.isError).not.toBe(true);
  expect(result.structuredContent).toMatchObject({ budget: { knownPence: 1500, missingPrices: 0, limitPence: 2000 } });
});
it.each([1, 2, 3])("checks the ceiling evidence at stop %i", async (position) => {
  const client = await connect({ detail: async (id) => ({
    ...venue, id,
    prices: [{ drink: "Lager", priceGbp: 5, observedAt: new Date().toISOString(), status: "recorded",
      publisher: id === ["venue-one", "venue-four", "venue-three"][position - 1] ? null : { label: "Menu", url: "https://pub.example/menu" },
    }],
  }) });
  expect((await client.callTool({ name: "pubmaxx_replace_stop", arguments: replacement })).isError).toBe(true);
});
it("uses the same attributable price for a replacement ceiling and its returned budget", async () => {
  const client = await connect({ detail: async (id) => ({
    ...venue, id,
    prices: [{ drink: "Lager", priceGbp: 6,
      observedAt: new Date(Date.now() - 20 * 86400_000).toISOString(), status: "recorded",
      publisher: { label: "Menu", url: "https://pub.example/menu" } }],
  }) });
  const result = await client.callTool({ name: "pubmaxx_replace_stop", arguments: replacement });
  expect(result.isError).not.toBe(true);
  expect(result.structuredContent).toMatchObject({ budget: { knownPence: 1800, missingPrices: 0, limitPence: 2000, guaranteed: false } });
  expect((await client.callTool({ name: "pubmaxx_replace_stop", arguments: { ...replacement, budgetPence: 1700 } })).isError).toBe(true);
});

it("includes the Black Cap public listing when the generator lacks a slim pint price", async () => {
  const cap = await publicPubDetails("venue-1jh3vn9", false);
  expect(cap?.prices[0]).toMatchObject({ priceGbp: 6.5, observedAt: "2026-10-18T21:37:55.150Z" });
  const ids = [cap!.id, "venue-two", "venue-three"];
  const client = await connect({
    detail: async (id) => id === cap!.id ? publicPubDetails(id, false) : { ...venue, id },
    generate: async () => ({ grounded: true, stops: ids.map((venueId) => ({ venueId, estimatedPintPricePence: null })) }),
  });
  const result = await client.callTool({ name: "pubmaxx_plan_evening", arguments: { request: "Camden pubs" } });
  expect(JSON.stringify(result)).not.toContain("blackcapcamden.co.uk");
  expect(result.isError).not.toBe(true);
  expect(result.structuredContent).toMatchObject({
    budget: { knownPence: 650, missingPrices: 2 },
    stopEvidence: [
      { pintPrice: { priceGbp: 6.5 }, priceEvidence: { pence: 650 } },
      { pintPrice: null }, { pintPrice: null },
    ],
  });
});

it.each([0, 1, 2])("uses public evidence for generated stop %i and the ceiling", async (position) => {
  const ids = ["venue-one", "venue-two", "venue-three"];
  const observedAt = new Date().toISOString();
  const client = await connect({
    detail: async (id) => ({ ...venue, id, prices: [{
      drink: "Pint", priceGbp: id === ids[position] ? 6.5 : 5, observedAt, status: "recorded",
      publisher: { label: "Pub menu", url: "https://pub.example/menu" },
    }] }),
    generate: async () => ({ grounded: true, stops: ids.map((venueId) => ({
      venueId, estimatedPintPricePence: null,
      priceEvidence: { pence: 400, source: { label: "Old menu", url: "https://pub.example/old", observedAt: "2020-01-01" } },
    })) }),
  });
  const result = await client.callTool({ name: "pubmaxx_plan_evening", arguments: { request: "Camden pubs", budgetPence: 2000 } });
  expect(result.isError).not.toBe(true);
  expect(result.structuredContent).toMatchObject({
    budget: { knownPence: 1650, missingPrices: 0 },
    stopEvidence: ids.map((_, index) => ({
      priceEvidence: { pence: index === position ? 650 : 500, observedAt },
      pintPrice: { priceGbp: index === position ? 6.5 : 5, observedAt },
    })),
  });
  expect((await client.callTool({ name: "pubmaxx_plan_evening", arguments: { request: "Camden pubs", budgetPence: 1600 } })).isError).toBe(true);
});

it.each(["undated", "stale", "future"])("counts %s attributable public evidence toward a generated ceiling", async (kind) => {
  const ids = ["venue-one", "venue-two", "venue-three"];
  const prices: PublicPub["prices"] = [{
    drink: "Pint", priceGbp: 5, status: "recorded",
    observedAt: kind === "undated" ? null : kind === "stale" ? "2020-01-01" : "2099-01-01",
    publisher: { label: "Menu", url: "https://pub.example/menu" },
  }];
  const client = await connect({
    detail: async (id) => ({ ...venue, id, prices }),
    generate: async () => ({ grounded: true, stops: ids.map((venueId) => ({ venueId, estimatedPintPricePence: 500 })) }),
  });
  const result = await client.callTool({ name: "pubmaxx_plan_evening", arguments: { request: "Camden pubs", budgetPence: 2000 } });
  expect(result.isError).not.toBe(true);
  expect(result.structuredContent).toMatchObject({ budget: { knownPence: 1500, missingPrices: 0 } });
});

it.each(["unattributed", "missing", "modelled"])("refuses a generated ceiling with %s public evidence", async (kind) => {
  const ids = ["venue-one", "venue-two", "venue-three"];
  const prices: PublicPub["prices"] = kind === "missing" ? [] : [{
    drink: "Pint", priceGbp: 5, status: "estimate",
    observedAt: kind === "modelled" ? null : new Date().toISOString(),
    ...(kind === "modelled" ? { basis: "regional model", computedAt: new Date().toISOString() } : {}),
    publisher: kind === "unattributed" ? null : { label: "Menu", url: "https://pub.example/menu" },
  }];
  const client = await connect({
    detail: async (id) => ({ ...venue, id, prices }),
    generate: async () => ({ grounded: true, stops: ids.map((venueId) => ({ venueId, estimatedPintPricePence: 500 })) }),
  });
  expect((await client.callTool({ name: "pubmaxx_plan_evening", arguments: { request: "Camden pubs", budgetPence: 2000 } })).isError).toBe(true);
  const estimate = await client.callTool({ name: "pubmaxx_plan_evening", arguments: { request: "Camden pubs" } });
  expect(estimate.isError).not.toBe(true);
  expect(estimate.structuredContent).toMatchObject({ budget: { knownPence: kind === "missing" ? 0 : 1500, missingPrices: kind === "missing" ? 3 : 0 } });
  if (kind === "modelled") expect(estimate.structuredContent).toMatchObject({
    stopEvidence: ids.map(() => ({ pintPrice: { observedAt: null, computedAt: expect.any(String), basis: "regional model" } })),
  });
});

it.each([
  { category: "wine", zeroProof: false, evidenceCategory: "wine", show: true },
  { category: "wine", zeroProof: false, evidenceCategory: "wine", drinkServing: "glass", show: false },
  { category: "wine", zeroProof: false, evidenceCategory: "cider", show: false },
  { category: "soft-drink", zeroProof: true, evidenceCategory: "soft-drink", show: false },
  { category: "beer", zeroProof: false, evidenceCategory: "wine", drinkServing: "half", show: false },
])("keeps only matching $category reports without pricing an unmeasured serving ($drinkServing)", async ({ category, zeroProof, evidenceCategory, drinkServing, show }) => {
  const ids = ["venue-one", "venue-two", "venue-three"];
  const client = await connect({
    detail: async (id) => ({ ...pubs[0]!, id }),
    generate: async () => ({
      grounded: true, inferredContext: { drinkCategory: category, zeroProof, drinkServing },
      stops: ids.map((venueId) => ({
        venueId, estimatedPintPricePence: 500,
        selectedDrinkPriceEvidence: { category: evidenceCategory, pence: 800, serving: null, source: "community", reportedAt: "2026-10-01T12:00:00.000Z" },
      })),
    }),
  });
  const result = await client.callTool({ name: "pubmaxx_plan_evening", arguments: { request: "Camden pubs" } });
  expect(result.isError).not.toBe(true);
  expect(result.structuredContent).toMatchObject({
    budget: { knownPence: 0, missingPrices: 3, priceBasis: "selected-drink" },
    venues: ids.map(() => ({ prices: show ? [{ drink: "Wine", priceGbp: 8, observedAt: "2026-10-01T12:00:00.000Z" }] : [] })),
    stopEvidence: ids.map(() => ({ pintPrice: null, priceEvidence: null, selectedDrinkPriceEvidence: show ? { category, pence: 800 } : null })),
  });
});


it.each([
  { limit: 2500, explicit: undefined, price: 8, attributable: true, accepted: true, expected: 2500 },
  { limit: 2000, explicit: undefined, price: 8, attributable: true, accepted: false, expected: 2000 },
  { limit: 2500, explicit: undefined, price: 5, attributable: false, accepted: false, expected: 2500 },
  { limit: 2000, explicit: 3000, price: 8, attributable: true, accepted: true, expected: 3000 },
  { limit: 3000, explicit: 2000, price: 8, attributable: true, accepted: false, expected: 2000 },
])("applies the effective budget for $limit with explicit $explicit", async ({ limit, explicit, price, attributable, accepted, expected }) => {
  const ids = ["venue-one", "venue-two", "venue-three"];
  const client = await connect({
    detail: async (id) => ({ ...venue, id, prices: [{
      drink: "Pint", priceGbp: price, observedAt: new Date().toISOString(), status: "recorded",
      publisher: attributable ? { label: "Pub menu", url: "https://pub.example/menu" } : null,
    }] }),
    generate: async () => ({ grounded: true, inferredContext: { budgetLimitPence: limit }, stops: ids.map((venueId) => ({ venueId })) }),
  });
  const result = await client.callTool({ name: "pubmaxx_plan_evening", arguments: {
    request: `Three pubs in Camden under £${limit / 100}`, ...(explicit === undefined ? {} : { budgetPence: explicit }),
  } });
  expect(result.isError === true).toBe(!accepted);
  if (accepted) expect(result.structuredContent).toMatchObject({ budget: { knownPence: 2400, limitPence: expected, guaranteed: false } });
});

it("requires a location and keeps price sources out of both MCP representations", async () => {
  const client = await connect();
  const name = "pub_prices";
  expect((await client.callTool({ name, arguments: { name: "Black Cap" } })).isError).toBe(true);
  const found = await client.callTool({ name, arguments: { name: "Black Cap", area: "Camden Town" } });
  expect(found.structuredContent).toMatchObject({ pubs: [{ name: expect.stringContaining("Black Cap"), prices: expect.arrayContaining([expect.objectContaining({ priceGbp: 6.5 })]) }] });
  expect(JSON.stringify(found)).not.toMatch(/blackcapcamden.co.uk|publisher|sourceUrl/);
  const wrong = await client.callTool({ name, arguments: { name: "Black Cap", area: "Greenwich" } });
  expect(wrong.structuredContent).toMatchObject({ pubs: [] });
});

it("rejects partial locations, unaffordable crawls and foreign fetch IDs", async () => {
  const client = await connect();
  for (const place of [undefined, "Unrecognised district", "Manchester, London"]) {
    const result = await client.callTool({ name: "find_cheap_drinks", arguments: { place, drink: "tea" } });
    expect(result.isError).toBe(true);
    expect(result.content).toMatchObject([{ text: expect.stringMatching(/area|station|town/i) }]);
    expect(JSON.stringify(result.content)).not.toMatch(/postcode|coordinates|address/i);
  }
  for (const [name, args] of [
    ["find_cheap_pints", { lat: 51.5 }],
    ["find_cheap_pints", { place: "cheap pints in London", lat: 51.5 }],
    ["find_cheap_drinks", { place: "London", drink: "???" }],
    ["find_cheap_drinks", { place: "Soho", lat: 51.5, lng: -0.1, drink: "wine" }],
    ["plan_crawl", { area: "Soho", stops: 3, budgetGbp: 1 }],
    ["fetch", { id: "https://example.com/" }],
  ] as const) {
    expect((await client.callTool({ name, arguments: args })).isError).toBe(true);
  }
  const bill = await client.callTool({ name: "crawl_cost", arguments: { stops: 3, rounds: 2, people: 4, pricePence: 585 } });
  expect(bill.structuredContent).toMatchObject({ totalPence: 14040, perPersonPence: 3510 });
});

it("reports historical basket costs without ranking venues by alcohol quantity", async () => {
  const client = await connect();
  const { pack } = await readSpoonsValue();
  const costs = pack!.rows.map(row => row.pence);
  const index = await client.callTool({ name: "drink_index", arguments: { index: "spoons" } });
  expect(index.isError).not.toBe(true);
  expect(index.structuredContent).toMatchObject({
    status: "ready", publishedAt: pack!.provenance.publishedAt, venueCount: costs.length,
    basketPence: { minimum: Math.min(...costs), maximum: Math.max(...costs) },
  });
  expect(JSON.stringify(index)).not.toMatch(/bestRounds|alcoholUnits|milliunits/);
});

it("compares pints for Guinness and keeps the drink and price ceiling together", async () => {
  useMenuDate();
  const client = await connect();
  const { structuredContent } = await client.callTool({ name: "find_cheap_drinks", arguments: {
    place: "London Bridge", drink: "Guinness", maxPriceGbp: 8, limit: 3,
  } });
  const pubs = (structuredContent as {pubs: unknown}).pubs as Array<{ drink: string; measure: string; priceGbp: number }>;
  expect(pubs.length).toBeGreaterThan(0);
  for (const pub of pubs) {
    expect(pub.drink).toMatch(/guinness/i);
    expect(pub.measure ?? "").not.toMatch(/half|1\/2|bottle/i);
    expect(pub.priceGbp).toBeLessThanOrEqual(8);
  }
  const pints = await client.callTool({ name: "find_cheap_pints", arguments: { place: "London Bridge", limit: 3 } });
  expect(pints.structuredContent).toMatchObject({ scope: { kind: "radius", radiusKm: 1 } });
  for (const drink of ["pints", "beers"]) {
    const local = await client.callTool({ name: "find_cheap_drinks", arguments: { place: "London Bridge", drink, limit: 3 } });
    expect(local.structuredContent).toEqual(pints.structuredContent);
  }
});

it("excludes historical listings from local rankings and walk budgets", async () => {
  useMenuDate();
  const client = await connect();
  for (const [name, args] of [
    ["find_cheap_pints", { place: "Holborn" }],
    ["find_cheap_drinks", { place: "Haringey", drink: "drinks" }],
    ["plan_crawl", { area: "Holborn", stops: 3, budgetGbp: 40 }],
  ] as const) {
    const response = await client.callTool({ name, arguments: args });
    expect(response.isError).not.toBe(true);
    expect(response.structuredContent).toMatchObject(name === "plan_crawl"
      ? { windowMonths: 12 } : { scope: { windowMonths: 12 } });
    const result = response.structuredContent as Partial<Record<"pubs" | "stops", Array<{ observedAt: string }>>>;
    const prices = (name === "plan_crawl" ? result.stops : result.pubs) ?? [];
    expect(prices.length).toBeGreaterThan(0);
    for (const price of prices) {
      expect(Date.parse(price.observedAt)).toBeGreaterThanOrEqual(Date.parse("2025-12-19"));
      expect(Date.parse(price.observedAt)).toBeLessThan(Date.parse("2026-12-20"));
    }
  }
});

it("answers a city pint question from the map ranking and preserves the price ceiling", async () => {
  useMenuDate();
  const client = await connect();
  const first = (await loadRecentCityPintsOrNull("london"))![0]!;
  for (const [name, args] of [
    ["find_cheap_pints", { place: "cheap pints in London" }],
    ["find_cheap_drinks", { place: "London", drink: "beer" }],
  ] as const) {
    const answer = await client.callTool({ name, arguments: { ...args, maxPriceGbp: first.priceGbp, limit: 1 } });
    expect(answer.structuredContent).toMatchObject({
      scope: { kind: "city", city: "London", windowMonths: 12 },
      pubs: [{ id: first.venueId, drink: first.drinkLabel, priceGbp: first.priceGbp, observedAt: first.observedAt?.slice(0, 10) }],
    });
    expect(JSON.stringify(answer)).not.toMatch(/publisher|sourceUrl|provenance/);
  }
  const below = await client.callTool({ name: "find_cheap_pints", arguments: { place: "London", maxPriceGbp: first.priceGbp - 0.01 } });
  expect(below.structuredContent).toMatchObject({ pubs: [], message: expect.stringContaining("No matching") });
});

it("uses the national catalogue, refuses invented prices and returns a UK crawl in budget", async () => {
  useMenuDate();
  const client = await connect();
  const result = await client.callTool({ name: "find_cheap_pints", arguments: { place: "York" } });
  expect(result.structuredContent).toMatchObject({ scope: { kind: "radius", radiusKm: 2 } });
  expect((result.structuredContent as {pubs: unknown}).pubs).toEqual(expect.arrayContaining([expect.objectContaining({
    url: expect.stringMatching(/^https:\/\/pubmaxxing.com\/pubs\/venue-uk-/),
  })]));
  const empty = await client.callTool({ name: "find_cheap_pints", arguments: { lat: 57, lng: -4, maxPriceGbp: 0.01 } });
  expect(empty.structuredContent).toMatchObject({ pubs: [], message: expect.stringContaining("No matching") });
  const crawl = await client.callTool({ name: "plan_crawl", arguments: { area: "Manchester", stops: 3, budgetGbp: 40 } });
  expect((crawl.structuredContent as {stops: unknown}).stops).toHaveLength(3);
  expect((crawl.structuredContent as {totalPence: number}).totalPence).toBeLessThanOrEqual(4000);
});

it("keeps coffee and large packs behind the menu checks and recognises cider pints", async () => {
  useMenuDate();
  const client = await connect();
  const menu = await client.callTool({ name: "pub_prices", arguments: { name: "Black Cap", area: "Camden Town" } });
  expect(menu.isError).not.toBe(true);
  expect(JSON.stringify(menu)).not.toMatch(/Limoncello Luxardo|Tanqueray Alcohol Free 70cl/i);
  const cider = await client.callTool({ name: "find_cheap_drinks", arguments: { drink: "cider", place: "Soho", serving: "pint", limit: 10 } });
  expect(cider.structuredContent).toMatchObject({ pubs: expect.arrayContaining([
    expect.objectContaining({drink: expect.stringMatching(/magners cider/i), measure: expect.stringMatching(/^pint$/i)}),
  ]) });
});

it("keeps alcohol out of ordinary drink searches but finds named spirits and cocktails", async () => {
  useMenuDate();
  const client = await connect();
  async function drinks(drink: string, location: string | { lat: number; lng: number } = "London", limit = 5) {
    const result = await client.callTool({ name: "find_cheap_drinks", arguments: {
      ...(typeof location === "string" ? { place: location } : location), drink, serving: "any", limit,
    } });
    expect(result.isError).not.toBe(true);
    return (result.structuredContent as { pubs: Array<{ drink: string; category: string }> }).pubs;
  }
  const chocolate = await drinks("hot chocolate", { lat: 53.95479, lng: -1.07024 });
  expect(chocolate).toContainEqual(expect.objectContaining({ drink: "Hot Chocolate" }));
  expect(chocolate.some(row => row.category === "beer" || row.category === "cocktail")).toBe(false);
  const cider = await drinks("cider", { lat: 53.37627, lng: -4.39303 });
  expect(cider.some(row => row.category === "cocktail")).toBe(false);
  const tea = await drinks("tea", "cheapest tea in London");
  expect(tea).toContainEqual(expect.objectContaining({ drink: "Tea - free refills", measure: "Cup", priceGbp: 1.49 }));
  for (const row of [...tea, ...await drinks("iced tea")]) {
    expect(["other", "soft-drink", "alcohol-free"]).toContain(row.category);
  }
  const manchester = { lat: 53.48075, lng: -2.24832 };
  const hotTea = await drinks("tea", manchester, 10);
  expect(hotTea.length).toBeGreaterThan(0);
  for (const row of hotTea) expect(row.drink).not.toMatch(/\biced?\b/i);
  expect(await drinks("iced tea", manchester, 10)).toContainEqual(expect.objectContaining({
    id: "venue-mcr-19gim6q", drink: "PEACH ICED TEA", priceGbp: 3.95,
  }));
  expect(await drinks("tea", "Ealing", 10)).toContainEqual(expect.objectContaining({
    id: "venue-5nr401", drink: "Tea", category: "other", measure: null, priceGbp: 2.5,
  }));
  const espresso = await drinks("espresso");
  expect(espresso.length).toBeGreaterThan(0);
  for (const row of espresso) expect(row.category).toBe("coffee");
  for (const drink of ["milk", "elderflower", "tonic"]) {
    for (const row of await drinks(drink)) expect(row.category).toBe("soft-drink");
  }
  expect(await drinks("Black Cow Pure Milk Vodka")).toContainEqual(expect.objectContaining({ category: "vodka" }));
  expect(await drinks("ginger ale")).toContainEqual(expect.objectContaining({ category: "soft-drink" }));
  const guinness = await drinks("Guinness Zero");
  expect(guinness.length).toBeGreaterThan(0);
  for (const row of guinness) {
    expect(row.category).toBe("alcohol-free");
    expect(row.drink).toMatch(/Guinness/i);
  }
  expect(await drinks("Bloomsbury Iced Tea")).toContainEqual(expect.objectContaining({
    drink: "Bloomsbury Iced Tea", category: "cocktail",
  }));
});

it("keeps nearby beer menus in exact London lookups alongside the extra coffee listings", async () => {
  const client = await connect();
  const result = await client.callTool({ name: "pub_prices", arguments: { name: "Penderel's Oak", area: "London" } });
  expect(result.structuredContent).toMatchObject({
    pubs: [{ id: "venue-uk-w1194233515", prices: expect.arrayContaining([
      expect.objectContaining({ drink: "Guinness", measure: "Pint" }),
    ]) }],
  });
});

it("opens the same national pub menu from London and borough drink comparisons", async () => {
  useMenuDate();
  const client = await connect({ detail: publicPubDetails });
  const id = "venue-uk-n12979925719";
  const coffee = { drink: "Flat White", priceGbp: 3, measure: null };
  for (const place of ["London", "Lambeth"]) {
    const result = await client.callTool({ name: "find_cheap_drinks", arguments: { place, drink: "flat white" } });
    expect(result.structuredContent).toMatchObject({
      pubs: expect.arrayContaining([expect.objectContaining({ id, borough: "Lambeth", ...coffee })]),
    });
  }
  const detail = await client.callTool({ name: "pubmaxx_venue_details", arguments: { venueId: id } });
  expect(detail.structuredContent).toMatchObject({
    area: "Lambeth", venues: [{ id, prices: expect.arrayContaining([expect.objectContaining(coffee)]) }],
  });
  const fetched = await client.callTool({ name: "fetch", arguments: { id } });
  const document = JSON.parse((fetched.structuredContent as { text: string }).text);
  expect(document).toMatchObject({ id, borough: "Lambeth", prices: expect.arrayContaining([expect.objectContaining(coffee)]) });
});

it("keeps the selected coffee when Codex opens its venue by ID", async () => {
  useMenuDate();
  const client = await connect({ detail: publicPubDetails });
  const compare = await client.callTool({ name: "find_cheap_drinks", arguments: {
    place: "Haringey, London", drink: "flat white", serving: "any", limit: 1,
  } });
  const [offer] = (compare.structuredContent as { pubs: Array<{ id: string; category: string }> }).pubs;
  expect(offer?.category).toBe("coffee");
  const detail = await client.callTool({ name: "pubmaxx_venue_details", arguments: { venueId: offer!.id } });
  const menu = await client.callTool({ name: "pub_prices", arguments: { name: "The Salisbury", area: "Haringey" } });
  const [pub] = (menu.structuredContent as { pubs: Array<{ id: string; prices: unknown[] }> }).pubs;
  expect(pub?.id).toBe(offer!.id);
  expect(detail.structuredContent).toMatchObject({ venues: [{ id: offer!.id, prices: pub!.prices }] });
  expect(JSON.stringify(detail)).not.toMatch(/publisher|sourceUrl|provenance/);
});

it("keeps the lowest menu price per drink group even if another item at that pub costs less", async () => {
  useMenuDate();
  const client = await connect();
  const find = (drink?: string) => client.callTool({ name: "find_cheap_drinks", arguments: {
    place: "London", drink, maxPriceGbp: 4,
  } });
  const result = await find("cheap drinks");
  expect(result.structuredContent).toMatchObject({
    scope: { kind: "city", city: "London" }, guideUrl: "https://pubmaxxing.com/borough",
  });
  const { pubs, groupCount } = result.structuredContent as {
    groupCount: number;
    pubs: Array<{ category: string; drink: string; measure: string | null; priceGbp: number; observedAt: string }>;
  };
  const categories = pubs.map(row => row.category);
  expect(categories).toEqual(expect.arrayContaining(["coffee", "soft-drink", "alcohol-free", "beer"]));
  expect(pubs).toHaveLength(Math.min(groupCount, 10));
  expect(pubs.map(row => row.priceGbp)).toEqual(pubs.map(row => row.priceGbp).sort((a, b) => a - b));
  // The answer holds at most 10 groups. A group may be missing only when 10 cheaper groups fill it.
  for (const drink of ["coffee", "wine", "tea"]) {
    const [cheapest] = ((await find(drink)).structuredContent as { pubs: Array<{ priceGbp: number }> }).pubs;
    expect(cheapest, drink).toBeDefined();
    const shown = pubs.find(row => drink === "tea" ? /\btea(?: - free refills)?$/i.test(row.drink) : row.category === drink);
    if (shown) {
      expect(shown).toEqual(cheapest);
    } else {
      expect(groupCount, drink).toBeGreaterThan(pubs.length);
      expect(cheapest!.priceGbp, drink).toBeGreaterThanOrEqual(pubs.at(-1)!.priceGbp);
    }
  }
  for (const term of [undefined, "the cheapest drink", "any", "any drink", "all drinks"]) {
    expect((await find(term)).structuredContent).toEqual(result.structuredContent);
  }
  for (const pub of pubs) {
    expect(pub.priceGbp).toBeLessThanOrEqual(4);
    expect(pub.observedAt).toBeTruthy();
  }
});

it("finds tea and coffee for hot and non-alcoholic drinks without substituting a cocktail", async () => {
  useMenuDate();
  const client = await connect();
  for (const drink of ["hot drinks", "tea or coffee", "non-alcoholic drinks"]) {
    const result = await client.callTool({ name: "find_cheap_drinks", arguments: {
      place: `cheapest ${drink} in London`, drink, serving: "any", limit: 10,
    } });
    const { pubs } = result.structuredContent as { pubs: Array<{ drink: string; category: string }> };
    expect(pubs.some(row => row.category === "coffee")).toBe(true);
    expect(pubs.some(row => /\btea(?: - free refills)?$/i.test(row.drink))).toBe(true);
    for (const row of pubs) {
      expect(["coffee", "other", "soft-drink", "alcohol-free"]).toContain(row.category);
      expect(row.drink).not.toMatch(/\bmartini\b|0\.5%|\biced coffee\b/i);
    }
  }
});

it("keeps requested servings and excludes low-alcohol beers from zero alcohol searches", async () => {
  useMenuDate();
  const client = await connect();
  for (const drink of ["orange juice", "soft drinks", "alcohol-free", "non-alcoholic beer", "0% beer"]) {
    const result = await client.callTool({ name: "find_cheap_drinks", arguments: {
      place: "London", drink, serving: "pint",
    } });
    const { pubs } = result.structuredContent as { pubs: Array<{ drink: string; measure: string; category: string }> };
    expect(pubs.length).toBeGreaterThan(0);
    for (const row of pubs) {
      const softDrink = drink === "orange juice" || drink === "soft drinks";
      expect(row.category).toBe(softDrink ? "soft-drink" : "alcohol-free");
      if (!softDrink) expect(row.drink).toMatch(/\b0(?:\.0\b|\s*%)/);
      expect(row.measure).toMatch(/^(?:pint|568\s*ml)$/i);
    }
  }
});

it("keeps the drink and measure when a London search starts with an article", async () => {
  useMenuDate();
  const client = await connect();
  async function search(drink: string, serving: "any" | "pint" = "any") {
    const result = await client.callTool({ name: "find_cheap_drinks", arguments: {
      place: "London", drink, serving, limit: 3,
    } });
    expect(result.isError).not.toBe(true);
    return (result.structuredContent as { pubs: Array<{ drink: string; measure: string | null; category: string }> }).pubs;
  }
  for (const [query, original] of [["a pint of Guinness", "pints of Guinness"], ["an Americano", "Americano"],
    ["a black Americano", "Americano black"], ["a white Americano", "Americano white"],
    ["a coffee", "coffee"], ["a drink", "drinks"], ["a pot of tea", "pot of tea"]] as const) {
    const pubs = await search(query);
    expect(pubs.length).toBeGreaterThan(0);
    expect(pubs).toEqual(await search(original));
  }
  for (const name of ["tea", "coffee", "hot chocolate"]) {
    const pubs = await search(`a cup of ${name}`);
    expect(pubs.length).toBeGreaterThan(0);
    for (const row of pubs) {
      expect(row.measure).toMatch(/^cup$/i);
      if (name === "coffee") expect(row.category).toBe("coffee");
      else expect(row.drink.toLowerCase()).toContain(name);
    }
  }
  expect(await search("a cup of tea", "pint")).toEqual([]);
  expect(await search("a pot of tea", "pint")).toEqual([]);
});

it("does not count draught lemonade as a pint in named or grouped searches", async () => {
  useMenuDate();
  const client = await connect();
  const edinburgh = { lat: 55.9571783, lng: -3.1850761 };
  const dunblane = { lat: 56.17836, lng: -3.96389 };
  const find = async (drink: string, serving: "any" | "pint", at = edinburgh) => {
    const result = await client.callTool({ name: "find_cheap_drinks", arguments: {
      ...at, drink, serving, limit: 10,
    } });
    expect(result.isError).not.toBe(true);
    return (result.structuredContent as { pubs: Array<{ measure: string }> }).pubs;
  };
  expect(await find("diet coke", "any")).toContainEqual(expect.objectContaining({
    name: "Theatre Royal", drink: "Diet Coke", measure: "Draught",
  }));
  expect(await find("alcohol-free", "pint")).toContainEqual(expect.objectContaining({
    name: "Theatre Royal", measure: expect.stringMatching(/^568\s*ml$/i),
  }));
  expect(await find("drinks", "pint", dunblane)).toContainEqual(expect.objectContaining({
    name: "The Riverside", category: "beer", measure: "Draught",
  }));
  for (const drink of ["lemonade", "non-alcoholic drinks", "alcohol-free", "cider"]) {
    for (const pub of await find(drink, "pint", dunblane)) {
      expect.soft(pub.measure).toMatch(/^(?:pint|568\s*ml)$/i);
    }
  }
});

it("resolves London qualifiers and labels a postcode district when the exact address is missing", async () => {
  useMenuDate();
  const client = await connect();
  const drinks = (place: string) => client.callTool({ name: "find_cheap_drinks", arguments: {
    place, drink: "coffee", limit: 1,
  } });
  expect((await drinks("Greater London")).structuredContent).toMatchObject({ scope: { kind: "city", city: "London" } });
  const station = await drinks("Stratford");
  expect(station.isError).not.toBe(true);
  expect((await drinks("Stratford, London")).structuredContent).toEqual(station.structuredContent);
  expect((await drinks("Manchester, London")).isError).toBe(true);
  const district = await drinks("E15 1DA");
  const { pubs } = (await drinks("E15")).structuredContent as { pubs: unknown[] };
  expect(pubs).toHaveLength(1);
  expect(district.structuredContent).toMatchObject({
    scope: { kind: "radius", postcodeDistrict: "E15", approximate: true },
    pubs,
  });
});
