import { afterEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  home: "https://example.com/",
  location: undefined as { address: string; postcode: string | null } | undefined,
  report: undefined as ((value: unknown) => void) | undefined,
}));

vi.mock("node:timers/promises", () => ({ setTimeout: async () => undefined }));
vi.mock("node:child_process", () => ({ execFileSync: () => "candidate" }));
vi.mock("node:util", async (importOriginal) => ({
  ...await importOriginal<typeof import("node:util")>(),
  parseArgs: () => ({ values: { out: "data-harvest/test", "exclude-hosts": "excluded.txt", "judgment-budget": "0" } }),
}));
vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();
  return {
    ...actual,
    mkdirSync: () => undefined,
    readFileSync: (...args: Parameters<typeof actual.readFileSync>) =>
      String(args[0]) === "excluded.txt" ? "" : actual.readFileSync(...args),
    writeFileSync: (path: string, value: string) => {
      if (path.endsWith("gap-report.json")) state.report?.(JSON.parse(value));
    },
  };
});
vi.mock("@/scripts/harvest/uk-prices/londonCoverageRoster", () => ({
  readCoverageInputs: () => ({
    targets: [{
      venueId: "venue-test", name: "Test Pub", kind: "pub", address: "1 Test Street", postcode: "NW1 1AA",
      ...state.location,
      borough: "Camden", url: state.home, host: "example.com", chain: false,
    }],
    known: [], boroughBaseline: {},
  }),
}));
vi.mock("@/lib/harvest/ukPriceJudgment.server", () => ({ judgeUkPriceCandidate: () => null }));
vi.mock("@/lib/samePubIdentity", () => ({ judgeSamePubPair: () => null, snippetFromVenueGroup: () => null }));

afterEach(() => {
  state.location = undefined;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it.each([
  ["14-16, Rupert Street, London", "14-16 Rupert St", 1],
  ["14–16 Rupert Street, London", "14–16 Rupert Street", 1],
  ["14-16, Rupert Street, London", "16 Rupert Street", 0],
  ["14-16, Rupert Street, London", "114-16 Rupert Street", 0],
  ["14-16, Rupert Street, London", "14-18 Rupert Street", 0],
  ["Rupert Street, London", "Rupert Street", 0],
  ["1, Test Street, London", "1 Test St", 1],
] as const)("checks the house number in %s before using a price from %s", async (address, printed, expected) => {
  vi.resetModules();
  vi.spyOn(process.stdout, "write").mockReturnValue(true);
  state.location = { address, postcode: null };
  vi.stubGlobal("fetch", async (input: string | URL | Request) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.endsWith("/robots.txt")) return new Response("User-agent: *\nAllow: /");
    const headers = { "content-type": "text/html" };
    if (url === state.home) return new Response(
      `<h1>Test Pub</h1><p>${printed}</p><a href="/drinks-menu">Drinks menu</a>`, { headers },
    );
    if (url.endsWith("/drinks-menu")) return new Response("<h2>In-pub menu</h2><p>Guinness pint £6.00</p>", { headers });
    throw new Error(`Unexpected request: ${url}`);
  });
  const report = new Promise<unknown>((resolve) => { state.report = resolve; });
  await import("@/scripts/harvest/uk-prices/london-coverage");
  expect(await report).toMatchObject({ overall: { withComparablePint: expected, ambiguous: 1 - expected } });
});

it("reports food, drinks and conditional deals once across copied menus", async () => {
  vi.resetModules();
  vi.spyOn(process.stdout, "write").mockReturnValue(true);
  state.home = "https://example.com/";
  vi.stubGlobal("fetch", async (input: string | URL | Request) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.endsWith("/robots.txt")) return new Response("User-agent: *\nAllow: /");
    let body: string;
    if (url === state.home) {
      body = '<h1>Test Pub</h1><p>1 Test Street NW1 1AA</p>' +
        '<a href="/drinks-menu">Drinks menu</a><a href="/our-menus">Our menus</a>' +
        '<h2>In-pub menu</h2><p>Guinness pint £7.60</p><p>Guinness rarebit £7.00</p>' +
        '<h2>Members only Tue–Fri 17:00–21:30</h2><h3>Happy hour</h3>' +
        '<p>Guinness pint £4.80 with a meal</p>';
    } else if (["https://example.com/drinks-menu", "https://example.com/our-menus"].includes(url)) {
      body = '<h2>In-pub menu</h2><p>Guinness pint £7.80</p>' +
        '<h2>Delivery menu</h2><p>Guinness pint £5.50</p>';
    } else {
      throw new Error(`Unexpected request: ${url}`);
    }
    return new Response(body, { headers: { "content-type": "text/html" } });
  });
  const report = new Promise<unknown>((resolve) => { state.report = resolve; });
  await import("@/scripts/harvest/uk-prices/london-coverage");
  expect(await report).toEqual(expect.objectContaining({
    overall: expect.objectContaining({
      attempted: 1, withPricedMenu: 1, withComparablePint: 1,
      candidateQuotes: 5, food: 1, drinks: 3, deals: 1,
    }),
  }));
});

it.each([
  ["https://example.com/", "https://example.com/legals/website-terms-and-conditions/", "prohibited", 0],
  ["https://example.com/", "https://example.com/legals/website-terms-and-conditions/", "permitted", 1],
  ["https://example.com/", "https://example.com/legals/website-terms-and-conditions/", "unreadable", 0],
  ["https://example.com/", "https://www.example.com/terms", "prohibited", 0],
  ["https://example.com/", "https://example.com/website-usage/", "personal-copy", 0],
  ["https://example.com/", "https://example.com/website-usage/", "permitted", 1],
  ["https://example.com/", "https://example.com/website-usage/", "unreadable", 0],
  ["https://example.com/", "https://example.com/website-usage/", "script-only", 0],
  ["https://example.com/", "https://example.com/terms", "blank", 0],
  ["https://www.example.com/", "http://example.com/terms", "prohibited", 0],
  ["http://example.com/", "https://www.example.com/terms", "robots-refused", 0],
  ["https://example.com/", "http://www.example.com/terms", "permitted", 1],
] as const)("checks %s terms at %s before extracting homepage prices", async (home, terms, policy, priced) => {
  vi.resetModules();
  vi.spyOn(process.stdout, "write").mockReturnValue(true);
  state.home = home;
  const requests: string[] = [];
  const viaIndex = terms.includes("/legals/");
  vi.stubGlobal("fetch", async (input: string | URL | Request) => {
    const url = input instanceof Request ? input.url : String(input);
    requests.push(url);
    if (url.endsWith("/robots.txt")) return new Response(
      `User-agent: *\n${policy === "robots-refused" && url === new URL("/robots.txt", terms).href ? "Disallow: /terms" : "Allow: /"}`,
    );
    if (url === home) return new Response(
      `<h1>Test Pub</h1><p>1 Test Street NW1 1AA</p><a href="${viaIndex ? "/legals/" : terms}">${terms.endsWith("/website-usage/") ? "Website usage" : "Terms"}</a>` +
      '<a href="#menu">Menu</a><h2>In-pub menu</h2><p>Guinness pint £6.00</p>',
      { headers: { "content-type": "text/html" } },
    );
    if (url === "https://example.com/legals/") return new Response(
      '<a href="/legals/">Legal</a><a href="website-terms-and-conditions/">Website terms</a>' +
      '<a href="website-terms-and-conditions/#copying">Copying</a><a href="https://elsewhere.example/terms">External</a>',
      { headers: { "content-type": "text/html" } },
    );
    if (url === terms && policy === "unreadable") return new Response(null, { status: 404 });
    if (url === terms && policy === "script-only") {
      return new Response("<script>renderTerms()</script>", { headers: { "content-type": "text/html" } });
    }
    if (url === terms && policy === "blank") return new Response("   ");
    if (url === terms && policy === "personal-copy") {
      return new Response("<p>Print for personal, non-commercial use, but all other copying is prohibited.</p>",
        { headers: { "content-type": "text/html" } });
    }
    if (url === terms) return new Response(
      policy === "prohibited" ? "You agree not to scrape this website." : "Public menu collection is permitted.",
      { headers: { "content-type": "text/plain" } },
    );
    throw new Error(`Unexpected request: ${url}`);
  });
  type Report = { overall: { withPricedMenu: number; blocked: number; candidateQuotes: number } };
  const report = new Promise<Report>((resolve) => {
    state.report = (value) => resolve(value as Report);
  });
  await import("@/scripts/harvest/uk-prices/london-coverage");
  const result = await report;
  expect(result.overall.withPricedMenu).toBe(priced);
  expect(result.overall.candidateQuotes).toBe(priced);
  expect(result.overall.blocked).toBe(priced ? 0 : 1);
  expect(requests).toContain(new URL("/robots.txt", terms).href);
  if (viaIndex) {
    expect(requests.filter((url) => url === terms)).toHaveLength(1);
    expect(requests).not.toContain("https://elsewhere.example/terms");
  }
  if (policy === "robots-refused") expect(requests).not.toContain(terms);
  else expect(requests).toContain(terms);
});
