import { describe, expect, it, vi } from "vitest";

import { fetchLocalPlaywrightMenuPage } from "@/scripts/lib/localPlaywrightMenuPage.mjs";

const MENU_URL = "https://www.greeneking.co.uk/pubs/greater-london/prospect-of-whitby/menu";
const htmlFetch = async () =>
  new Response("<html><body>bounded menu</body></html>", {
    headers: { "content-type": "text/html" },
  });

type MockRoute = {
  request: () => { url: () => string; resourceType: () => string; method: () => string };
  abort: (reason?: string) => Promise<void>;
  continue: () => Promise<void>;
  fulfill: (options: { status: number; headers: Record<string, string>; body: Buffer }) => Promise<void>;
};

function makePage(
  responseHeaders: Record<string, string> = { "content-type": "text/html" },
  links: { href: string; text: string }[] = [],
  html = "<html><body>Coke Zero £2.80</body></html>",
) {
  let routeHandler: ((route: MockRoute) => Promise<void>) | undefined;
  let websocketHandler: ((socket: { close: () => void }) => void) | undefined;
  let currentUrl = "";
  const page = {
    routeWebSocket: vi.fn((_pattern: RegExp, handler: (socket: { close: () => void }) => void) => {
      websocketHandler = handler;
    }),
    route: vi.fn(async (_pattern: string, handler: (route: MockRoute) => Promise<void>) => {
      routeHandler = handler;
    }),
    goto: vi.fn(async (targetUrl: string) => {
      currentUrl = targetUrl;
      return {
        ok: () => true,
        status: () => 200,
        allHeaders: async () => responseHeaders,
      };
    }),
    url: () => currentUrl,
    evaluate: vi.fn(async () => ({ markdown: "Coke Zero £2.80", links: [] })),
    locator: vi.fn(() => ({ evaluateAll: vi.fn(async () => links) })),
    content: vi.fn(async () => html),
  };
  const browser = { newPage: vi.fn(async () => page), close: vi.fn(async () => {}) };
  const browserType = { launch: vi.fn(async () => browser) };
  return {
    page,
    browser,
    browserType,
    getRouteHandler: () => routeHandler,
    getWebsocketHandler: () => websocketHandler,
  };
}

describe("local rendered menu page", () => {
  it("checks script redirects before fetching their destination", async () => {
    const { browserType, getRouteHandler } = makePage();
    const scriptUrl = "https://www.greeneking.co.uk/menu.js";
    const fetchImpl = vi.fn(async (url: Parameters<typeof fetch>[0]) => String(url) === MENU_URL
      ? htmlFetch()
      : new Response(null, { status: 302, headers: { location: "https://evil.example/menu.js" } }));
    await fetchLocalPlaywrightMenuPage(MENU_URL, {
      sourceId: "greene-king-menu-prices",
      browserType,
      fetchImpl,
      robotsChecker: async () => ({ allowed: true, reason: "allowed", evidence: "fixture" }),
    });
    const route = {
      request: () => ({ url: () => scriptUrl, resourceType: () => "script", method: () => "GET" }),
      abort: vi.fn(async () => {}),
      continue: vi.fn(async () => {}),
      fulfill: vi.fn(async () => {}),
    };
    await getRouteHandler()?.(route);
    expect(route.abort).toHaveBeenCalledWith("blockedbyclient");
    expect(route.continue).not.toHaveBeenCalled();
    expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual([MENU_URL, scriptUrl]);
  });

  it("refuses URL policy failures before launching Chromium", async () => {
    const { browserType } = makePage();
    await expect(
      fetchLocalPlaywrightMenuPage("https://slugandlettuce.co.uk/bars/soho/menus", {
        sourceId: "youngs-menu-prices",
        browserType,
        robotsChecker: async () => ({ allowed: true, reason: "allowed", evidence: "fixture" }),
      }),
    ).rejects.toThrow(/sourcePolicy refused/);
    expect(browserType.launch).not.toHaveBeenCalled();
  });

  it("blocks cross-origin resources and returns final URL for an allowed page", async () => {
    const { browserType, getRouteHandler } = makePage();
    const result = await fetchLocalPlaywrightMenuPage(MENU_URL, {
      sourceId: "greene-king-menu-prices",
      browserType,
      fetchImpl: htmlFetch,
      robotsChecker: async () => ({ allowed: true, reason: "allowed", evidence: "fixture" }),
    });
    expect(result.finalUrl).toBe(MENU_URL);

    const route = {
      request: () => ({ url: () => "https://evil.example/pixel.js", resourceType: () => "script", method: () => "GET" }),
      abort: vi.fn(async () => {}),
      continue: vi.fn(async () => {}),
      fulfill: vi.fn(async () => {}),
    };
    await getRouteHandler()?.(route);
    expect(route.abort).toHaveBeenCalledWith("blockedbyclient");
    expect(route.continue).not.toHaveBeenCalled();

    const documentRoute = {
      request: () => ({ url: () => MENU_URL, resourceType: () => "document", method: () => "GET" }),
      abort: vi.fn(async () => {}),
      continue: vi.fn(async () => {}),
      fulfill: vi.fn(async () => {}),
    };
    await getRouteHandler()?.(documentRoute);
    expect(documentRoute.fulfill).toHaveBeenCalledWith({
      status: 200,
      headers: {
        "content-type": "text/html",
        "content-length": String(Buffer.byteLength("<html><body>bounded menu</body></html>")),
      },
      body: Buffer.from("<html><body>bounded menu</body></html>"),
    });
    expect(documentRoute.continue).not.toHaveBeenCalled();
  });

  it("blocks same-origin paths disallowed by robots", async () => {
    const { browserType, getRouteHandler } = makePage();
    const route = {
      request: () => ({ url: () => "https://www.greeneking.co.uk/private.js", resourceType: () => "script", method: () => "GET" }),
      abort: vi.fn(async () => {}),
      continue: vi.fn(async () => {}),
      fulfill: vi.fn(async () => {}),
    };
    await fetchLocalPlaywrightMenuPage(MENU_URL, {
      sourceId: "greene-king-menu-prices",
      browserType,
      fetchImpl: htmlFetch,
      robotsChecker: async (url: string) => ({
        allowed: !new URL(url).pathname.startsWith("/private"),
        reason: new URL(url).pathname.startsWith("/private") ? "robots-disallowed" : "allowed",
        evidence: "fixture",
      }),
    });
    await getRouteHandler()?.(route);
    expect(route.abort).toHaveBeenCalledWith("blockedbyclient");
  });

  it("refuses a disallowed top-level menu before launching Chromium", async () => {
    const { browserType } = makePage();
    await expect(
      fetchLocalPlaywrightMenuPage("https://www.youngs.co.uk/our-pubs", {
        sourceId: "youngs-menu-prices",
        browserType,
        fetchImpl: htmlFetch,
        robotsChecker: async () => ({ allowed: false, reason: "robots-disallowed", evidence: "Disallow: /" }),
      }),
    ).rejects.toThrow(/robots\.txt refused/);
    expect(browserType.launch).not.toHaveBeenCalled();
  });
});
