import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { __resetPintDrops } from "@/lib/pintDrops";
import { namedMenuPrices } from "@/lib/chatgpt/drinks.server";
import * as detailReader from "@/lib/venueDetailIndex";
import * as bundleReader from "@/lib/ukPriceBundle.server";
import { POST, GET, OPTIONS } from "@/app/api/mcp/route";

// Independent scenarios have separate rate windows. All calls within a scenario share one.
beforeEach(__resetPintDrops);

function request(body: unknown, headers: Record<string, string> = {}) {
  return new Request("http://localhost:38761/api/mcp", { method: "POST", headers: {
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
    expect(guide.pints.length).toBeLessThanOrEqual(3);
    expect(guide.pints[0]).toMatchObject({
      pub: expect.any(String), priceGbp: expect.any(Number), url: expect.stringMatching(/^https:\/\/pubmaxxing\.com\/pubs\//),
    });
  }
});

it("links to the public pub page and limits menu examples across cards, lookups and research", async () => {
  const branch = { name: "The Salisbury", area: "Haringey" };
  const query = "Menu at The Salisbury in Haringey";
  const { results: [page] } = await callPageTool("search", { query });
  const { venues: [card] } = await callPageTool("pubmaxx_search_venues", { query });
  const { venues: [detail] } = await callPageTool("pubmaxx_venue_details", { venueId: page.id });
  const { pubs: [menu] } = await callPageTool("pub_prices", branch);
  const { pubs: [pub] } = await callPageTool("pub_details", branch);
  const fetched = await callPageTool("fetch", { id: page.id });
  expect(fetched.url).toBe(page.url);
  for (const row of [card, detail, menu, pub, JSON.parse(fetched.text)]) {
    expect(row.id).toBe(page.id);
    expect(row.href ?? row.url).toBe(page.url);
    expect(row.prices.length).toBeGreaterThan(0);
    expect(row.prices.length).toBeLessThanOrEqual(3);
    expect(row.prices).toMatchObject(menu.prices);
    expect(JSON.stringify(row)).not.toMatch(/publisher|sourceUrl|provenance/);
  }
});

it.each([
  ["Half a pint of lemonade", /lemonade/i, "1/2 Pint"],
  ["Flat white", /flat white/i, "Cup"],
  ["What is the price for a flat white", /flat white/i, "Cup"],
  ["Cup of English breakfast tea price", /english breakfast tea/i, "Cup"],
  ["Half a pint of lemonade prices", /lemonade/i, "1/2 Pint"],
] as const)("keeps the selected %s through separate search and fetch requests", async (item, drink, measure) => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-19T12:00:00Z") });
  onTestFinished(() => { vi.useRealTimers(); });
  const query = item + " at The Salisbury in Haringey";
  const { results: [page] } = await callPageTool("search", { query });
  const { venues: [card] } = await callPageTool("pubmaxx_search_venues", { query });
  expect(card.prices).toMatchObject([{ drink: expect.stringMatching(drink), measure, status: "recorded" }]);
  expect(page.url).toBe(card.href);
  expect(page.id).toBe(card.prices[0].listingId);
  const fetched = await callPageTool("fetch", { id: page.id });
  const listing = JSON.parse(fetched.text);
  const { priceGbp, observedAt } = card.prices[0];
  expect(listing.prices).toMatchObject([{ drink: expect.stringMatching(drink), measure, priceGbp, observedAt }]);
  expect(fetched).toMatchObject({ id: page.id, url: page.url });
  expect(listing).toMatchObject({ id: card.id, url: card.href });
  const reopened = await callPageTool("pubmaxx_venue_details", { venueId: page.id });
  expect(reopened.venues).toMatchObject([{ id: card.id, href: card.href, prices: listing.prices }]);
  expect(page.id).not.toMatch(/lemonade|flat white|Haringey/i);
  const filtered = await callPageTool("search", { query: query + " for £" + priceGbp.toFixed(2) });
  expect(filtered.results).toEqual([page]);
  const cheaper = await callPageTool("search", { query: query + " under £" + priceGbp.toFixed(2) });
  expect(cheaper.results).toEqual([]);
  const changed = page.id.slice(0, -1) + (page.id.endsWith("a") ? "b" : "a");
  const response = await POST(request({ jsonrpc: "2.0", id: 8, method: "tools/call", params: {
    name: "fetch", arguments: { id: changed },
  } }));
  const { result } = await response.json();
  expect(result.isError).toBe(true);
  expect(JSON.stringify(result)).not.toContain("priceGbp");
});

it("returns a separate page for each requested hot drink at one pub", async () => {
  const query = "Tea and coffee at The Salisbury in Haringey";
  const { results } = await callPageTool("search", { query });
  const { venues: [pub] } = await callPageTool("pubmaxx_search_venues", { query });
  expect(results).toHaveLength(2);
  expect(pub.prices).toHaveLength(2);
  expect(pub.prices.some((row: { drink: string }) => /tea$/i.test(row.drink))).toBe(true);
  expect(pub.prices.some((row: { category: string }) => row.category === "coffee")).toBe(true);
  expect(results.map((row: { id: string }) => row.id)).toEqual(pub.prices.map((row: { listingId: string }) => row.listingId));
  for (const [index, page] of results.entries()) {
    const fetched = await callPageTool("fetch", { id: page.id });
    expect(fetched.title).toBe(page.title);
    expect(JSON.parse(fetched.text)).toMatchObject({ id: pub.id, prices: [pub.prices[index]] });
  }
});

it("selects each requested group before limiting answers and matches a distinctive part of a menu name", () => {
  const offer = (drink: string, category = "coffee") => ({
    drink, category, measure: "Cup", priceGbp: 2, observedAt: "2026-12-12",
  });
  const first = offer("Espresso");
  const tea = offer("English breakfast tea", "other");
  const menu = [first, offer("Flat white"), offer("Mocha"), tea];
  expect(namedMenuPrices(menu, { drink: "Tea and coffee" })).toEqual([first, tea]);
  const beer = { ...offer("Brewery Quasar Reserve", "beer"), measure: "Pint" };
  expect(namedMenuPrices([beer], { drink: "Quasar" })).toEqual([beer]);
});

it("never substitutes the pub's ordinary pint for a missing menu item", async () => {
  for (const question of ["What is the price of Quasar", "How much is Quasar", "Quasar prices", "What does Quasar cost"]) {
    const input = { query: question + " at The Salisbury in Haringey?" };
    expect((await callPageTool("search", input)).results).toEqual([]);
    expect((await callPageTool("pubmaxx_search_venues", input)).venues).toEqual([]);
  }
});

it("keeps pub information discoverable even when detailed prices cannot load", async () => {
  const missing = vi.spyOn(detailReader, "lookupVenueDetail").mockResolvedValue({ status: "unavailable" });
  onTestFinished(() => { missing.mockRestore(); });
  for (const topic of ["Opening hours", "Entry prices", "Beer garden", "Live music", "Admission prices"]) {
    const input = { query: topic + " at The Salisbury in Haringey" };
    const { results } = await callPageTool("search", input);
    expect(results).toMatchObject([{ id: "venue-19svw63" }]);
    const { venues } = await callPageTool("pubmaxx_search_venues", input);
    expect(venues).toMatchObject([{ id: results[0].id, prices: [] }]);
  }
});

it("keeps the branch link and the unavailable state without substituting a price", async () => {
  const query = "Flat white at The Salisbury in Haringey";
  const { results: [selected] } = await callPageTool("search", { query });
  const unavailable = vi.spyOn(bundleReader, "ukPriceBundleRowsFor").mockResolvedValue({ status: "unavailable", rows: [] });
  onTestFinished(() => { unavailable.mockRestore(); });
  const { results } = await callPageTool("search", { query });
  expect(results).toMatchObject([{ id: "venue-19svw63", url: selected.url, title: expect.stringMatching(/unavailable/i) }]);
  const expected = { id: "venue-19svw63", priceReads: { bundle: "unavailable" }, prices: [] };
  const cards = await callPageTool("pubmaxx_search_venues", { query });
  expect(cards).toMatchObject({ venues: [{ ...expected, href: selected.url }], priceNotice: expect.stringMatching(/unavailable/i) });
  for (const id of [selected.id, results[0].id]) {
    const fetched = await callPageTool("fetch", { id });
    expect(JSON.parse(fetched.text)).toMatchObject({ ...expected, url: selected.url, message: expect.stringMatching(/unavailable/i) });
    const detail = await callPageTool("pubmaxx_venue_details", { venueId: id });
    expect(detail.venues).toMatchObject([{ ...expected, href: selected.url }]);
  }
  for (const tool of ["pub_details", "pub_prices"]) {
    const result = await callPageTool(tool, { name: "The Salisbury", area: "Haringey" });
    expect(result.pubs).toMatchObject([{ ...expected, url: selected.url }]);
  }
  const bound = { query: query + " under £5" };
  expect((await callPageTool("search", bound)).results).toEqual([]);
  expect((await callPageTool("pubmaxx_search_venues", bound)).venues).toEqual([]);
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
  expect(results).toMatchObject([{ id: expect.stringMatching(/^venue-19svw63:/), url: "https://pubmaxxing.com/pubs/venue-19svw63" }]);
  const { venues } = await read("pubmaxx_search_venues", { query });
  expect(venues).toMatchObject([{ id: "venue-19svw63", prices: [{
    drink: expect.stringMatching(/^english breakfast tea$/i), measure: "Cup", status: "recorded",
  }] }]);
  const menu = await read("fetch", { id: results[0].id });
  expect(menu.url).toBe(results[0].url);
  const { drink, measure, priceGbp, observedAt } = venues[0].prices[0];
  expect(JSON.parse(menu.text)).toMatchObject({ id: venues[0].id, prices: [{ drink, measure, priceGbp, observedAt }] });

  const item = "English breakfast tea at The Salisbury in Haringey";
  const cheaper = "Show me " + item + " under £" + (priceGbp + 0.01).toFixed(2);
  const affordable = await read("pubmaxx_search_venues", { query: cheaper });
  expect(affordable.venues).toMatchObject([{ id: "venue-19svw63", prices: [{ drink, measure, priceGbp, observedAt }] }]);
  const strict = item + " under £" + priceGbp.toFixed(2);
  expect((await read("search", { query: strict })).results).toEqual([]);
  expect((await read("pubmaxx_search_venues", { query: strict })).venues).toEqual([]);
});

async function call(name: string, args: Record<string, unknown>) {
  const response = await POST(request({ jsonrpc: "2.0", id: 6, method: "tools/call", params: { name, arguments: args } }));
  expect(response.status).toBe(200);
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
  const selected = await call("search", { query: item + "£3 or less?" });
  const url = "https://pubmaxxing.com/pubs/venue-i60qoa";
  const page = selected.results.find((row: { url: string }) => row.url === url);
  const listing = await call("fetch", { id: page.id });
  expect(JSON.parse(listing.text)).toMatchObject({ id: "venue-i60qoa", prices: [{ drink: "Diet Coke", measure: "330ml", priceGbp: 3 }] });
  const strict = await call("search", { query: item + "less than £3?" });
  expect(strict.results).not.toContainEqual(expect.objectContaining({ url }));
  const exact = await call("search", { query: item + "£3.01?" });
  expect(exact.results).not.toContainEqual(expect.objectContaining({ url }));
});

it("resolves questions about a branch and respects at inside the pub name", async () => {
  for (const query of ["Opening hours", "Facilities", "Food", "Live music"].map(topic => topic + " at The Salisbury in Haringey")) {
    const { results } = await callPageTool("search", { query });
    expect(results).toMatchObject([{ id: "venue-19svw63" }]);
    expect(await callPageTool("pubmaxx_search_venues", { query })).toMatchObject({ venues: [{ id: results[0].id }] });
  }
  for (const query of ["Howl at The Moon in Hackney", "Food at Howl at The Moon in Hackney"]) {
    const { results } = await callPageTool("search", { query });
    expect(results).toMatchObject([{ id: "venue-wrpmzq" }]);
  }
  const unavailable = { query: "999ml lemonade at The Salisbury in Haringey" };
  expect((await callPageTool("search", unavailable)).results).toEqual([]);
  expect((await callPageTool("pubmaxx_search_venues", unavailable)).venues).toEqual([]);
});

it.each(["pints in Lambeth borough for £5", "cheap drinks in London without alcohol", "cheap pints in London"])(
  "reopens the first ranked price alone in research and the widget for %s", async query => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-19T12:00:00Z") });
    onTestFinished(() => { vi.useRealTimers(); });
    const { results: [page] } = await callPageTool("search", { query });
    const { venues: [card] } = await callPageTool("pubmaxx_search_venues", { query });
    const { drink, category, measure, priceGbp, observedAt } = card.prices[0];
    expect(card.prices[0].listingId).toBe(page.id);
    if (query.includes("£5")) expect(priceGbp).toBe(5);
    if (query.includes("without alcohol")) expect(category).not.toBe("beer");
    const fromMap = query === "cheap pints in London";
    const price = { drink, category, measure, priceGbp, observedAt,
      ...(fromMap && { evidence: "city-map", mapUrl: expect.stringMatching(/^https:\/\/pubmaxxing\.com\/map/) }),
    };
    expect(card.prices[0]).toMatchObject(price);
    const fetched = await callPageTool("fetch", { id: page.id });
    expect(JSON.parse(fetched.text)).toMatchObject({ id: card.id, url: card.href, prices: [price] });
    const reopened = await callPageTool("pubmaxx_venue_details", { venueId: page.id });
    expect(reopened.venues).toMatchObject([{ id: card.id, href: card.href, prices: [price] }]);
    if (fromMap) {
      expect(JSON.parse(fetched.text).message).toMatch(/city map/i);
      expect(reopened.priceNotice).toMatch(/city map/i);
    }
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
  ["Cup of English breakfast tea price in Haringey", "Cup of English breakfast tea", "Haringey"],
  ["Half a pint of lemonade prices in Haringey", "Half a pint of lemonade", "Haringey"],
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
  expect(results[0].url).toBe(pubs[0].url);
  expect(results.slice(0, pubs.length).map((page: { id: string }) => page.id))
    .toEqual(pubs.map((offer: { listingId: string }) => offer.listingId));
  const fetched = await call("fetch", { id: results[0].id });
  const { id, drink: name, measure, priceGbp, observedAt } = pubs[0];
  expect(JSON.parse(fetched.text)).toMatchObject({ id, prices: [{ drink: name, measure, priceGbp, observedAt }] });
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
