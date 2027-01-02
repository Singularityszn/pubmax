import { describe, expect, it, onTestFinished, vi } from "vitest";
import { pricesFor } from "@/lib/chatgpt/drinks.server";
import * as places from "@/lib/chatgpt/places.server";
import * as menus from "@/lib/venueMenu";
import { POST as directoryPost } from "@/app/api/mcp/openai/route";
import { POST, GET, OPTIONS } from "@/app/api/mcp/route";

function request(body: unknown, headers: Record<string, string> = {}, path = "/api/mcp") {
  return new Request("http://localhost:38761" + path, { method: "POST", headers: {
    host: "localhost:38761", "content-type": "application/json", accept: "application/json, text/event-stream", ...headers,
  }, body: JSON.stringify(body) });
}
describe("public MCP HTTP boundary", () => {
  it("rejects a foreign Host even when the request URL and forwarded host are allowed", async () => {
    const input = request({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }, {
      host: "attacker.example", "x-forwarded-host": "pubmaxxing.com", origin: "https://chatgpt.com",
    });
    const response = await POST(input);
    expect(response.status).toBe(403);
    expect(response.headers.has("Access-Control-Allow-Origin")).toBe(false);
    expect(await response.json()).toMatchObject({ code: "FORBIDDEN", retryable: false });
    expect((await OPTIONS(input)).status).toBe(403);
  });

  it.each(["pubmaxxing.com", "LOCALHOST:38761", "127.0.0.1:38761", "[::1]:38761"])("accepts the allowed Host %s", async (host) => {
    expect((await OPTIONS(request({}, { host }))).status).toBe(204);
  });

  it("initializes stateless MCP and discovers the real tools without account credentials", async () => {
    const init = await POST(request({ jsonrpc: "2.0", id: 1, method: "initialize", params: {
      protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "pubmaxx-proof", version: "1" },
    } }));
    expect(init.status).toBe(200);
    expect(init.headers.get("mcp-session-id")).toBeNull();
    expect(init.headers.get("cache-control")).toBe("no-store");
    expect(await init.json()).toMatchObject({ result: { serverInfo: { name: "pubmaxx-night-architect", title: "PUBMAXX" } } });
    const response = await POST(request({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.result.tools).toHaveLength(16);
    for (const tool of body.result.tools) {
      expect(tool.title).toBeTruthy();
      expect(tool.annotations.title).toBe(tool.title);
      expect(tool.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
    }
  });
  it("refuses foreign origins, malformed JSON and excessive bodies", async () => {
    expect((await POST(request({}, { origin: "https://attacker.example" }))).status).toBe(403);
    expect((await POST(request({ text: "x".repeat(33_000) }))).status).toBe(413);
    const malformed = await POST(new Request("http://localhost:38761/api/mcp", { method: "POST", headers: { host: "localhost:38761", "content-type": "application/json" }, body: "{" }));
    expect(malformed.status).toBe(400);
    expect(await malformed.json()).toMatchObject({ code: "MALFORMED_REQUEST", retryable: false });
    expect((await OPTIONS(request({}, { origin: "https://attacker.example" }))).status).toBe(403);
  });
});

async function callPageTool(name: string, args: Record<string, string> = {}) {
  const response = await POST(request({ jsonrpc: "2.0", id: 7, method: "tools/call", params: { name, arguments: args } }));
  expect(response.status).toBe(200);
  const { result } = await response.json();
  expect(result.isError, result.content[0]?.text).not.toBe(true);
  expect(JSON.parse(result.content[0].text)).toEqual(result.structuredContent);
  return result.structuredContent;
}

it("offers a place picker for near me and keeps a named area local", async () => {
  const { results } = await callPageTool("search", { query: "pubs near me" });
  expect(results).toMatchObject([{ url: "https://pubmaxxing.com/near" }]);
  for (const query of [
    "Where near me can I find coffee for less than £3?",
    "Which pubs near me have coffee under £3?",
    "Do any pubs nearby serve a flat white?",
    "Where can I get lemonade near me?",
  ]) {
    expect((await callPageTool("search", { query })).results).toEqual(results);
    const cards = await callPageTool("pubmaxx_search_venues", { query });
    expect(cards).toMatchObject({ areaPicker: results[0], venues: [], question: expect.stringContaining("town") });
    expect(cards.question).not.toMatch(/postcode|coordinates|£/i);
  }
  const finder = await callPageTool("fetch", { id: results[0].id });
  expect(finder).toMatchObject({ ...results[0], text: expect.stringContaining("town or area") });
  expect(finder.text).not.toMatch(/postcode|coordinates|£/i);
  const local = await callPageTool("search", { query: "pubs near me in Shoreditch" });
  expect(local.results[0].url).toMatch(/^https:\/\/pubmaxxing\.com\/pubs\//);
  const cards = await callPageTool("pubmaxx_search_venues", { query: "pubs near me in Shoreditch" });
  expect(cards.areaPicker).toBeUndefined();
  expect(cards.venues.length).toBeGreaterThan(0);
});

it("returns citable city guides for the cheapest pints without assuming the user's location", async () => {
  const { results } = await callPageTool("search", { query: "the cheapest pints" });
  expect(results.length).toBeGreaterThan(0);
  expect(await callPageTool("search", { query: "Where are the cheapest pints in the UK?" })).toEqual({ results });
  for (const page of results) {
    expect(page.url).toMatch(/^https:\/\/pubmaxxing\.com\/(?:borough|places\/[a-z-]+)$/);
    const document = await callPageTool("fetch", { id: page.id });
    expect(document).toMatchObject(page);
    const guide = JSON.parse(document.text);
    expect(guide.pints[0]).toMatchObject({
      pub: expect.any(String), priceGbp: expect.any(Number), url: expect.stringMatching(/^https:\/\/pubmaxxing\.com\/pubs\//),
    });
  }
});

it("returns a citable London pint comparison with separate pint and borough highs", async () => {
  const { results } = await callPageTool("search", { query: "Where is the most expensive pint in London?" });
  expect(results).toHaveLength(1);
  expect(results[0].url).toBe("https://pubmaxxing.com/pint-index");
  const document = await callPageTool("fetch", { id: results[0].id });
  expect(document).toMatchObject(results[0]);
  const report = JSON.parse(document.text);
  const index = await callPageTool("pint_index");
  expect(report.highestRecordedPint).toEqual(index.highestRecordedPint);
  expect(report.highestRecordedPint).toMatchObject({
    name: expect.any(String), priceGbp: expect.any(Number), observedAt: expect.stringMatching(/^\d{4}-\d\d-\d\d/),
  });
  expect(report.highestBoroughAverage.averageGbp).toBe(Math.max(...index.boroughs.map((row: { averageGbp: number }) => row.averageGbp)));
  expect(report.highestRecordedPint.priceGbp).toBeGreaterThanOrEqual(report.highestBoroughAverage.averageGbp);
  expect(report.observationWindow).toEqual(index.observationWindow);
});

it.each(["https://claude.ai", "https://chatgpt.com"])("allows anonymous MCP negotiation and reads from %s", async origin => {
  const input = request({ jsonrpc: "2.0", id: 4, method: "tools/list" }, { origin });
  const probe = request({ jsonrpc: "2.0", id: 1, method: "server/discover" }, {
    origin, "MCP-Protocol-Version": "unsupported", "MCP-Method": "server/discover",
  });
  const preflight = await OPTIONS(new Request(input.url, {
    method: "OPTIONS", headers: {
      host: new URL(input.url).host, origin, "Access-Control-Request-Method": "POST",
      "Access-Control-Request-Headers": "content-type,mcp-protocol-version,mcp-method,mcp-name",
    },
  }));
  expect(preflight.status).toBe(204);
  const headers = preflight.headers.get("Access-Control-Allow-Headers")?.toLowerCase().split(/,\s*/);
  expect(headers).toEqual(expect.arrayContaining(["mcp-protocol-version", "mcp-method", "mcp-name"]));
  const unsupported = await POST(probe);
  expect(unsupported.status).toBe(400);
  const stream = await GET(new Request(input.url, { headers: input.headers }));
  expect(stream.status).toBe(405);
  expect(stream.headers.get("Allow")).toBe("POST, OPTIONS");
  for (const response of [preflight, unsupported, stream, await POST(input)]) {
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe(origin);
    expect(response.headers.has("Access-Control-Allow-Credentials")).toBe(false);
    expect(response.headers.get("Vary")).toContain("Origin");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  }
});

it("finds the same named pub by area and keeps a named drink tied to the cited menu", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-19T12:00:00Z") });
  onTestFinished(() => { vi.useRealTimers(); });
  async function read(name: string, args: Record<string, string>) {
    const response = await POST(request({ jsonrpc: "2.0", id: 7, method: "tools/call", params: { name, arguments: args } }));
    const { result } = await response.json();
    expect(result.isError, result.content[0].text).not.toBe(true);
    return result.structuredContent;
  }
  const camden = await read("search", { query: "The Ice Wharf in Camden" });
  expect(camden.results).toMatchObject([{ id: "venue-17u2i1w" }]);
  const cards = await read("pubmaxx_search_venues", { query: "The Ice Wharf, Camden" });
  expect(cards.venues).toMatchObject([{ id: camden.results[0].id }]);
  const national = { query: "The Roundhouse, Wandsworth" };
  expect((await read("search", national)).results).toMatchObject([{ id: "venue-uk-w99420375" }]);
  expect((await read("pubmaxx_search_venues", national)).venues).toMatchObject([{ id: "venue-uk-w99420375", area: "Wandsworth" }]);
  expect((await read("search", { query: "The Roundhouse, Haringey" })).results).toEqual([]);
  const wimbledon = await read("search", { query: "The Hand in Hand, Wimbledon, London" });
  expect(wimbledon.results).toMatchObject([{ id: "venue-1pfypco" }]);
  for (const tool of ["pub_details", "pub_prices"]) {
    const lookup = await read(tool, { name: "Hand in Hand", area: "Wimbledon" });
    expect(lookup.pubs).toMatchObject([{ id: wimbledon.results[0].id }]);
  }
  const wrongTown = await read("search", { query: "The Salisbury in Salisbury" });
  expect(wrongTown.results).not.toContainEqual(expect.objectContaining({ id: "venue-19svw63" }));
  expect((await read("search", { query: "The Ice Wharf in Leeds" })).results).toEqual([]);

  const query = "What is the price of English breakfast tea at The Salisbury in Haringey, London?";
  const { results } = await read("search", { query });
  expect(results).toMatchObject([{ id: "venue-19svw63", url: "https://pubmaxxing.com/pubs/venue-19svw63" }]);
  const { venues } = await read("pubmaxx_search_venues", { query });
  expect(venues).toMatchObject([{ id: results[0].id, prices: [{
    drink: expect.stringMatching(/^english breakfast tea$/i), measure: "Cup", status: "recorded",
  }] }]);
  const menu = await read("fetch", { id: results[0].id });
  expect(menu.url).toBe(results[0].url);
  const { drink, measure, priceGbp, observedAt } = venues[0].prices[0];
  expect(JSON.parse(menu.text).prices).toContainEqual(expect.objectContaining({ drink, measure, priceGbp, observedAt }));

  const item = "English breakfast tea at The Salisbury in Haringey";
  const cheaper = "Show me " + item + " under £" + (priceGbp + 0.01).toFixed(2);
  const affordable = await read("pubmaxx_search_venues", { query: cheaper });
  expect(affordable.venues).toMatchObject([{ id: results[0].id, prices: [{ drink, measure, priceGbp, observedAt }] }]);
  const strict = item + " under £" + priceGbp.toFixed(2);
  expect((await read("search", { query: strict })).results).toEqual([]);
  expect((await read("pubmaxx_search_venues", { query: strict })).venues).toEqual([]);
});

async function call(name: string, args: Record<string, unknown>) {
  const response = await POST(request({ jsonrpc: "2.0", id: 6, method: "tools/call", params: { name, arguments: args } }));
  const { result } = await response.json();
  expect(result.isError).not.toBe(true);
  return result.structuredContent;
}

it("applies exact, inclusive and strict budgets to the requested volume before ranking pubs", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-19T12:00:00Z") });
  onTestFinished(() => { vi.useRealTimers(); });
  const item = "Which pubs in Lambeth borough serve 330ml Diet Cokes for ";
  const { venues } = await call("pubmaxx_search_venues", { query: item + "£3 or less?" });
  expect(venues).toContainEqual(expect.objectContaining({ id: "venue-i60qoa" }));
  for (const { prices } of venues) {
    expect(prices).toMatchObject([{ drink: "Diet Coke", measure: "330ml", status: "recorded" }]);
    expect(prices[0].priceGbp).toBeLessThanOrEqual(3);
  }
  const strict = await call("search", { query: item + "less than £3?" });
  expect(strict.results).not.toContainEqual(expect.objectContaining({ id: "venue-i60qoa" }));
  const exact = await call("search", { query: item + "£3.01?" });
  expect(exact.results).not.toContainEqual(expect.objectContaining({ id: "venue-i60qoa" }));
});

it.each([
  ["Where are the cheapest pubs in London?", "drinks", "London"],
  ["What is the cheapest drink at a pub in London?", "drinks", "London"],
  ["cheap pubs Camden", "drinks", "Camden"],
  ["cheap drinks near me, Oxford", "drinks", "Oxford"],
  ["Do any pubs nearby serve a flat white in Camden?", "flat white", "Camden"],
  ["Are there any pubs in London with tea?", "tea", "London"],
  ["cheap pints Soho", "pints", "Soho"],
  ["cheapest flat white Haringey", "flat white", "Haringey"],
  ["soft drink prices London", "soft drink", "London"],
  ["pub prices in Glasgow", "drinks", "Glasgow"],
  ["coffee prices in Haringey", "coffee", "Haringey"],
  ["cheap drinks in London without alcohol", "non-alcoholic drinks", "London"],
  ["drinks without alcohol near King's Cross station", "non-alcoholic drinks", "King's Cross station"],
])("compares the requested drink groups for %s", async (query, drink, place) => {
  const { pubs } = await call("find_cheap_drinks", { place, drink, limit: 8 });
  expect(pubs.length).toBeGreaterThan(0);
  const { venues } = await call("pubmaxx_search_venues", { query, limit: 8 });
  expect(venues.flatMap((venue: { prices: unknown[] }) => venue.prices)).toHaveLength(pubs.length);
  for (const { id, priceGbp, measure, drink: name } of pubs) {
    expect(venues).toContainEqual(expect.objectContaining({
      id,
      prices: expect.arrayContaining([expect.objectContaining({ drink: name, priceGbp, measure })]),
    }));
  }
  const { results } = await call("search", { query });
  expect(results[0].id).toBe(pubs[0].id);
});

it("keeps bottles and unrecorded servings out of a glass of wine search", async () => {
  const query = "How much is a glass of wine in London pubs?";
  const { venues } = await call("pubmaxx_search_venues", { query });
  expect(venues.length).toBeGreaterThan(0);
  for (const { prices } of venues) {
    expect(prices).toMatchObject([{
      category: "wine", measure: expect.stringMatching(/^(?:125|175|250)\s?ml$/i), status: "recorded",
    }]);
  }
});

describe("OpenAI directory", () => {
  async function rpc(method: string, params: object) {
    const input = request({ jsonrpc: "2.0", id: 1, method, params }, { origin: "https://chatgpt.com" }, "/api/mcp/openai");
    const response = await directoryPost(input);
    expect(response.status).toBe(200);
    return (await response.json()).result;
  }

  it("exposes only menu comparison and local history, including for direct tool calls", async () => {
    const list = { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} };
    const foreign = await directoryPost(request(list, { origin: "https://attacker.example" }, "/api/mcp/openai"));
    expect(foreign.status).toBe(403);
    expect(foreign.headers.has("Access-Control-Allow-Origin")).toBe(false);

    const { tools } = await rpc("tools/list", {});
    const direct = await directoryPost(request(list, {}, "/api/mcp/openai"));
    expect(direct.status).toBe(200);
    expect((await direct.json()).result.tools).toEqual(tools);
    expect(tools.map((t: { name: string }) => t.name).sort()).toEqual(["compare_refreshments", "venue_history", "venue_refreshments"]);
    for (const [name, args] of [
      ["plan_crawl", { place: "Camden", stops: 3, budgetGbp: 40 }],
      ["find_cheap_pints", { place: "London" }],
      ["compare_refreshments", { place: "London", drink: "beer" }],
    ]) {
      expect((await rpc("tools/call", { name, arguments: args })).isError).toBe(true);
    }
  });

  it("returns only recent, recognised items and servings even when a venue miscategorises its menu", async () => {
    const observedAt = new Date(Date.now() - 40 * 86_400_000).toISOString();
    const safe = { drink: "Latte", measure: "Cup", priceGbp: 3, observedAt };
    const origin = await places.locate({ place: "Haringey" }, false);
    const branch = (await places.londonMenus(origin, true)).find(row => row.pub.name === "The Salisbury")!;
    const pub = { ...branch.pub };
    const venues = vi.spyOn(places, "londonMenus").mockResolvedValue([{ ...branch, pub }]);
    onTestFinished(() => { venues.mockRestore(); });
    const cup = { id: "latte", name: "Latte", category: "coffee" as const, servingSize: "Cup", priceGbp: 3,
      provenance: { source: "Menu", licence: "Test", observedAt } };
    const menu = vi.spyOn(menus, "venueMenuForInspector").mockReturnValue([
      cup,
      { ...cup, provenance: { ...cup.provenance, observedAt: new Date(Date.now() - 400 * 86_400_000).toISOString() } },
      { ...cup, name: "House Special", priceGbp: 1.25 },
      { ...cup, name: "Irish coffee", priceGbp: 1.5 },
      { ...cup, category: "soft-drink", name: "Mystery cooler", priceGbp: 1.75 },
      { ...cup, name: "Espresso Martini" },
      { ...cup, category: "soft-drink", name: "Rum & Coke" },
      { ...cup, category: "other", name: "Long Island Iced Tea" },
      { ...cup, category: "beer", name: "Coffee" },
      { ...cup, servingSize: "Cup with whisky" },
      { ...cup, name: "Mocha", abv: 4, priceGbp: 1 },
      { ...cup, name: "Macchiato", alcoholType: "alcoholic", priceGbp: 2 },
      { ...cup, name: "Lemonade", category: "soft-drink", abv: 0.5 },
    ]);
    onTestFinished(() => { menu.mockRestore(); });
    expect((await pricesFor(pub))[0]).toEqual({ ...safe, drink: "Mocha", category: "coffee", priceGbp: 1 });
    for (const query of [
      { place: "Haringey" },
      { place: "Haringey", drink: "coffee" },
      { place: "Haringey", drink: "latte", maxPriceGbp: 3 },
    ]) {
      const comparison = await rpc("tools/call", { name: "compare_refreshments", arguments: query });
      expect(comparison.structuredContent.results).toMatchObject([safe]);
    }
    const softDrinks = await rpc("tools/call", {
      name: "compare_refreshments", arguments: { place: "Haringey", drink: "soft drinks" },
    });
    expect(softDrinks.structuredContent.results).toEqual([]);
    const result = await rpc("tools/call", {
      name: "venue_refreshments", arguments: { name: "The Salisbury", place: "Haringey" },
    });
    expect(result.structuredContent.menu).toEqual([safe]);
    expect(JSON.parse(result.content[0].text)).toEqual(result.structuredContent);
    expect(result.structuredContent.results[0]).not.toHaveProperty("url");
  });
});
