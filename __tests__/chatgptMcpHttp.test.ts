import { describe, expect, it } from "vitest";
import { POST, GET, OPTIONS } from "@/app/api/mcp/route";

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

  it("rejects a missing Host instead of trusting the request URL", async () => {
    const input = request({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} });
    input.headers.delete("host");
    expect((await POST(input)).status).toBe(403);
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

it("searches a real district and returns only public sourced venue fields", async () => {
  const response = await POST(request({ jsonrpc: "2.0", id: 3, method: "tools/call", params: {
    name: "pubmaxx_search_venues", arguments: { query: "Soho", limit: 3 },
  } }));
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body.result.isError).not.toBe(true);
  expect(body.result.structuredContent.venues).toHaveLength(3);
  for (const pub of body.result.structuredContent.venues) {
    expect(pub.href).toBe(`https://pubmaxxing.com/pubs/${pub.id}`);
    expect(JSON.stringify(body.result)).not.toMatch(/publisher|pint-prices\.com|cheapestpint\.uk/);
    expect(pub.latitude).toBeGreaterThan(51);
    for (const price of pub.prices) expect(price).toMatchObject({ observedAt: expect.toBeOneOf([null, expect.any(String)]), status: expect.toBeOneOf(["recorded", "estimate"]) });
  }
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

it.each([
  ["search", "cheapest pint in Camden"], ["search", "Where can I get a pint for under £5 in London?"],
  ["pubmaxx_search_venues", "cheap pubs in Shoreditch"], ["find_cheap_pints", "cheap pints near King's Cross"],
])("answers the chat question %s %j with real pubs", async (name, query) => {
  const argumentsFor = name === "find_cheap_pints" ? { place: query } : { query };
  const response = await POST(request({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name, arguments: argumentsFor } }));
  const body = await response.json();
  expect(body.result.isError).not.toBe(true);
  const found = body.result.structuredContent ?? JSON.parse(body.result.content[0].text);
  expect((found.results ?? found.venues ?? found.pubs).length).toBeGreaterThan(0);
});

it("keeps the same local results when London follows the place without a comma", async () => {
  async function pints(place: string) {
    const response = await POST(request({
      jsonrpc: "2.0", id: 9, method: "tools/call",
      params: { name: "find_cheap_pints", arguments: { place, limit: 2 } },
    }));
    const { result } = await response.json();
    if (result.isError) return null;
    const answer = result.structuredContent ?? JSON.parse(result.content[0].text);
    return answer.pubs.map((pub: { id: string }) => pub.id);
  }

  const islington = await pints("Islington, London");
  expect(islington?.length).toBeGreaterThan(0);
  expect(await pints("Islington London")).toEqual(islington);
  expect(await pints("Islington Greater London UK")).toEqual(islington);
  const station = await pints("Waterloo Station, London");
  expect(station?.length).toBeGreaterThan(0);
  expect(await pints("Waterloo Station London")).toEqual(station);
  expect(await pints("Manchester London")).toBeNull();
  expect((await pints("City of London"))?.length).toBeGreaterThan(0);
  expect((await pints("Tower of London"))?.length).toBeGreaterThan(0);
});

it("finds a named pub before reading its name as a place", async () => {
  const response = await POST(request({ jsonrpc: "2.0", id: 5, method: "tools/call", params: {
    name: "pubmaxx_search_venues", arguments: { query: "The Victoria", limit: 3 },
  } }));
  const { venues } = (await response.json()).result.structuredContent;
  expect(venues.length).toBeGreaterThan(0);
  for (const pub of venues) expect(pub.name).toMatch(/victoria/i);
});
