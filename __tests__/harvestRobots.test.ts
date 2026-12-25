// The venue lanes follow whatever website the curated dataset holds, so the
// hand-written source table cannot cover them. This is the check that does:
// every host is asked, and a host that will not answer is refused.

import { describe, expect, it, vi } from "vitest";

import {
  createRobotsChecker,
  looksLikeHtmlDocument,
  parseRobotsTxt,
  robotsAllows,
} from "@/lib/harvest/robots";

// FIXTURE BODIES. Each is the shape of something a UK pub host really served at
// /robots.txt during the 2026-09-04 crawl, cut to what the classifier reads.
const ORDINARY_HTML_PAGE = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>The Red Lion, Barnes | Home</title>
<link rel="stylesheet" href="/assets/site.css">
</head>
<body>
<nav><a href="/">Home</a> <a href="/drinks">Drinks</a> <a href="/food">Food</a></nav>
<h1>Welcome to The Red Lion</h1>
<p>Open every day from noon. Real ale, Sunday roasts, dogs welcome.</p>
</body>
</html>`;

const CLOUDFLARE_CHALLENGE_PAGE = `<!DOCTYPE html>
<html lang="en-US">
<head>
<title>Just a moment...</title>
<meta http-equiv="refresh" content="390">
</head>
<body class="no-js">
<div class="main-wrapper" role="main">
<h1>www.nicholsonspubs.co.uk</h1>
<p>Verifying you are human. This may take a few seconds.</p>
<script src="/cdn-cgi/challenge-platform/h/b/orchestrate/chl_page/v1?ray=abc"></script>
</div>
</body>
</html>`;

const REAL_RULES_FILE = `# The Red Lion
User-agent: *
Disallow: /admin/
Disallow: /basket
Sitemap: https://redlionbarnes.co.uk/sitemap.xml
`;

function robotsResponse(body: string, status = 200): Response {
  return new Response(body, { status, headers: { "content-type": "text/plain" } });
}

describe("reading a robots.txt", () => {
  it("binds every user-agent named before a group's first rule", () => {
    const rules = parseRobotsTxt(`
User-agent: GPTBot
User-agent: CloudflareBrowserRenderingCrawler
Disallow: /

User-agent: *
Allow: /
`);
    expect(robotsAllows(rules, "/whats-on").allowed).toBe(false);
    expect(robotsAllows(rules, "/whats-on").agent).toBe("cloudflarebrowserrenderingcrawler");
  });

  it("honours restrictions for the product crawler", () => {
    const rules = parseRobotsTxt("User-agent: PUBMAXXHarvest\nDisallow: /private\n");
    expect(robotsAllows(rules, "/private/menu").allowed).toBe(false);
  });

  it("matches on the longest prefix and lets a more specific Allow win", () => {
    const rules = parseRobotsTxt(`
User-agent: *
Disallow: /private/
Allow: /private/public-page
`);
    expect(robotsAllows(rules, "/private/secret").allowed).toBe(false);
    expect(robotsAllows(rules, "/private/public-page").allowed).toBe(true);
  });

  it("honours wildcard and end-anchored patterns", () => {
    const rules = parseRobotsTxt("User-agent: *\nDisallow: /*?session=\nDisallow: /tmp$\n");
    expect(robotsAllows(rules, "/page?session=1").allowed).toBe(false);
    expect(robotsAllows(rules, "/tmp").allowed).toBe(false);
    expect(robotsAllows(rules, "/tmpfiles").allowed).toBe(true);
  });

  it("refuses an oversized rules file instead of trusting its prefix", async () => {
    const body = `User-agent: *\nAllow: /\n${"#".repeat(512 * 1024)}\nDisallow: /private`;
    const check = createRobotsChecker({ fetchImpl: vi.fn(async () => robotsResponse(body)) as unknown as typeof fetch });
    expect((await check("https://example.com/private")).allowed).toBe(false);
  });
});

describe("asking a host before reading it", () => {
  it.each([
    "http://127.0.0.1/admin",
    "https://www.tobycarvery.co.uk/robots.txt",
    "file:///etc/passwd",
  ])("never requests a policy-refused robots redirect: %s", async (refused) => {
    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      const location = String(input) === "https://thepub.co.uk/robots.txt" ? "/rules" : refused;
      return new Response(null, { status: 302, headers: { location } });
    });
    const check = createRobotsChecker({ fetchImpl });

    expect(await check("https://thepub.co.uk/menu")).toMatchObject({ allowed: false, reason: "robots-unreadable" });
    expect(await check("https://thepub.co.uk/drinks")).toMatchObject({ allowed: false, reason: "robots-unreadable" });
    expect(fetchImpl.mock.calls.map(([url]) => String(url))).toEqual([
      "https://thepub.co.uk/robots.txt",
      "https://thepub.co.uk/rules",
    ]);
    expect(fetchImpl.mock.calls.every(([, init]) => init?.redirect === "manual")).toBe(true);
  });

  it("applies rules from a permitted cross-host robots redirect to the original page", async () => {
    const target = "https://rules.thepub.co.uk/policy.txt";
    const fetchImpl = vi.fn<typeof fetch>(async (input) =>
      String(input) === "https://thepub.co.uk/robots.txt"
        ? new Response(null, { status: 302, headers: { location: target } })
        : robotsResponse("User-agent: *\nDisallow: /private\n"),
    );
    const check = createRobotsChecker({ fetchImpl });

    expect(await check("https://thepub.co.uk/private/menu")).toMatchObject({ allowed: false, reason: "robots-disallowed" });
    expect(await check("https://thepub.co.uk/menu")).toMatchObject({ allowed: true, reason: "allowed" });
    expect(fetchImpl.mock.calls.map(([url]) => String(url))).toEqual(["https://thepub.co.uk/robots.txt", target]);
  });

  it("refuses a page the host disallows for our renderer, and names the rule", async () => {
    const fetchImpl = vi.fn(async () =>
      robotsResponse("User-agent: *\nAllow: /\n\nUser-agent: CloudflareBrowserRenderingCrawler\nDisallow: /\n"),
    );
    const check = createRobotsChecker({ fetchImpl: fetchImpl as unknown as typeof fetch });
    const decision = await check("https://edinborocastlepub.co.uk/events");
    expect(decision.allowed).toBe(false);
    expect(decision.reason).toBe("robots-disallowed");
    expect(decision.evidence).toContain("cloudflarebrowserrenderingcrawler");
  });

  it("refuses a 200 body that is neither a rules file nor an HTML document", async () => {
    const fetchImpl = vi.fn(async () => robotsResponse('{"error":"not found"}'));
    const check = createRobotsChecker({ fetchImpl: fetchImpl as unknown as typeof fetch });
    const decision = await check("https://example.com/whats-on");
    expect(decision.allowed).toBe(false);
    expect(decision.reason).toBe("robots-unreadable");
    expect(decision.robots).toBe("not-a-rules-file");
  });

  // AN ORDINARY HTML PAGE ON A 200 IS AN ABSENT RULES FILE. Captain's ruling of
  // 2026-09-05 ("Crawl them") over the 254 UK pub hosts that route /robots.txt
  // to their own site: no rules were published, which RFC 9309 section
  // 2.3.1.3 reads as no restriction, the same permission a 404 gives.
  describe("an ordinary HTML page served where a rules file should be", () => {
    it("does not admit a rules file, whose Disallow lines are still honoured", async () => {
      const fetchImpl = vi.fn(async () => robotsResponse(REAL_RULES_FILE));
      const check = createRobotsChecker({ fetchImpl: fetchImpl as unknown as typeof fetch });
      const drinks = await check("https://redlionbarnes.co.uk/drinks");
      expect(drinks.allowed).toBe(true);
      expect(drinks.reason).toBe("allowed");
      expect(drinks.robots).toBe("rules-file");
      expect(drinks.sitemaps).toEqual(["https://redlionbarnes.co.uk/sitemap.xml"]);
      const admin = await check("https://redlionbarnes.co.uk/admin/users");
      expect(admin.allowed).toBe(false);
      expect(admin.reason).toBe("robots-disallowed");
      expect(admin.robots).toBe("rules-file");
      expect(looksLikeHtmlDocument(REAL_RULES_FILE)).toBe(false);
    });
  });

  // A CHALLENGE IS A DOOR, NOT A PAGE. The admission above is for a host that
  // served its site; a host that served an interstitial served nothing we were
  // let through to, and it stays refused at every status.
  describe("a challenge page served where a rules file should be", () => {
    it("stays refused on a 200", async () => {
      const fetchImpl = vi.fn(async () => robotsResponse(CLOUDFLARE_CHALLENGE_PAGE));
      const check = createRobotsChecker({ fetchImpl: fetchImpl as unknown as typeof fetch });
      const decision = await check("https://www.nicholsonspubs.co.uk/whats-on");
      expect(decision.allowed).toBe(false);
      expect(decision.reason).toBe("robots-unreadable");
      expect(decision.robots).toBe("challenge-page");
    });
  });

  // NOTHING ELSE IS LOOSENED. A status that refuses us refuses us whatever the
  // body says, an ordinary HTML page included.
  it.each([401, 403, 429, 500, 502, 503])("still refuses a %s, even when its body is an ordinary page", async (status) => {
    const fetchImpl = vi.fn(async () => new Response(ORDINARY_HTML_PAGE, { status, headers: { "content-type": "text/html" } }));
    const check = createRobotsChecker({ fetchImpl: fetchImpl as unknown as typeof fetch });
    const decision = await check("https://smallpub.co.uk/drinks");
    expect(decision.allowed).toBe(false);
    expect(decision.reason).toBe("robots-unreadable");
    expect(decision.robots).toBe("http-refused");
  });

  // A NETWORK FAILURE IS NOT A REFUSAL. The page is still not taken, and the
  // finding is named for what happened rather than for permission nobody
  // withheld.
  it("names a host it could not reach unreachable rather than refusing us", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error("getaddrinfo ENOTFOUND");
    });
    const check = createRobotsChecker({ fetchImpl: fetchImpl as unknown as typeof fetch });
    const decision = await check("https://gone.example/whats-on");
    expect(decision.allowed).toBe(false);
    expect(decision.reason).toBe("robots-unreachable");
    expect(decision.robots).toBe("unreachable");
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
});
