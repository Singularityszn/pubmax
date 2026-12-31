import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { resolveRobots } from "next/dist/build/webpack/loaders/metadata/resolve-route-data";
import { parseRobotsTxt, robotsAllows } from "@/lib/harvest/robots";

// Layout / page imports pull server-only modules; stub like cityMapMetadata.
// next/font is not runnable under vitest; stub faces so the root layout can
// export metadata without constructing real font CSS.
// The root layout reads each Google face's generated fallback from
// style.fontFamily, so the stub keeps next/font's "primary, fallback" shape.
vi.mock("next/font/google", () => {
  const face = () => ({
    className: "font-mock",
    variable: "--font-mock",
    style: { fontFamily: "'Mock', 'Mock Fallback'" },
  });
  return {
    Bricolage_Grotesque: face,
    Plus_Jakarta_Sans: face,
    Space_Grotesk: face,
    Inter: face,
  };
});
vi.mock("next/font/local", () => ({
  default: () => ({ className: "font-mock", variable: "--font-mock" }),
}));

import robots from "@/app/robots";
import { securityProxy } from "@/proxy";

afterEach(() => {
  vi.unstubAllEnvs();
});

function ruleList(
  policy: ReturnType<typeof robots>,
): Array<{
  userAgent?: string | string[];
  allow?: string | string[];
  disallow?: string | string[];
}> {
  return Array.isArray(policy.rules) ? policy.rules : [policy.rules];
}

describe("search crawlers use the public/private policy", () => {
  const searchAgents = ["Googlebot", "Bingbot", "DuckDuckBot", "facebookexternalhit",
    "OAI-SearchBot", "ChatGPT-User", "PerplexityBot", "Claude-SearchBot", "Claude-User", "meta-webindexer", "Applebot"];
  const publicPaths = ["/", "/sitemap.xml", "/llms-full.txt", "/about", "/map", "/crawls", "/historic", "/tonight", "/plan", "/pint-index", "/bar-tab/venue-eltcmh", "/ledger/venue-eltcmh", "/board/venue-eltcmh"];
  // Shared links: readable for their preview, and noindex on the page itself.
  const sharedLinks = ["/rounds/BCDFGH", "/rounds/opengraph-image", "/invite/shared-token"];
  const privatePaths = ["/data/uk_prices/rows.json", "/api/plans", "/api/heritage", "/admin", "/messages/inbox", "/profile", "/activity", "/auth/callback", "/p/private-drop", "/api/rounds/BCDFGH", "/plan/private-id", "/map/arrival"];

  it("refuses AI and bulk collection while keeping the permission notice readable", () => {
    vi.stubEnv("VERCEL_ENV", "production");
    const parsed = parseRobotsTxt(resolveRobots(robots()));
    for (const agent of ["meta-externalagent", "Amazonbot", "GPTBot", "Google-Extended", "Applebot-Extended", "ClaudeBot", "AhrefsBot"]) {
      const group = parsed.groups.get(agent.toLowerCase()) ?? parsed.groups.get("*")!;
      const rules = { groups: new Map([["*", group]]), sitemaps: parsed.sitemaps };
      for (const path of ["/", "/map", "/llms-full.txt", "/data/uk_base/manifest.json", "/api/home-card"]) {
        expect(robotsAllows(rules, path).allowed, agent + path).toBe(false);
      }
      expect(robotsAllows(rules, "/terms").allowed).toBe(true);
    }
  });

  it.each(searchAgents)("lets %s read public documents and public cards, while excluding private paths", (agent) => {
    vi.stubEnv("VERCEL_ENV", "production");
    // Exercise Next's emitted robots document with the real parser and path
    // evaluator. RFC 9309 selects the matching group, or * when absent.
    const parsed = parseRobotsTxt(resolveRobots(robots()));
    const selected = parsed.groups.get(agent.toLowerCase()) ?? parsed.groups.get("*");
    expect(selected).toBeDefined();
    const rules = { groups: new Map([["*", selected!]]), sitemaps: parsed.sitemaps };
    for (const path of [...publicPaths, ...sharedLinks, "/api/home-card", "/api/pint-card"]) {
      expect(robotsAllows(rules, path).allowed, `${agent} ${path}`).toBe(true);
    }
    for (const path of [...privatePaths, "/api/plan-card"]) {
      expect(robotsAllows(rules, path).allowed, `${agent} ${path}`).toBe(false);
    }
  });

  it.each(["Googlebot", "Bingbot", "Twitterbot"])("keeps only the search indexers off action addresses (%s)", (agent) => {
    vi.stubEnv("VERCEL_ENV", "production");
    const parsed = parseRobotsTxt(resolveRobots(robots()));
    const selected = parsed.groups.get(agent.toLowerCase()) ?? parsed.groups.get("*");
    const rules = { groups: new Map([["*", selected!]]), sitemaps: parsed.sitemaps };
    const indexer = agent !== "Twitterbot";
    for (const path of ["/map?sel=venue-eltcmh", "/map/glasgow?sel=venue-glw-1b7qd04", "/login?from=%2Fpubs", "/plan?build=1", "/moment?returnTo=%2Fpubs"]) {
      expect(robotsAllows(rules, path).allowed, `${agent} ${path}`).toBe(!indexer);
    }
    for (const path of ["/map", "/map/glasgow", "/login", "/plan", "/map-first-paint-init.js?v=1"]) {
      expect(robotsAllows(rules, path).allowed, `${agent} ${path}`).toBe(true);
    }
  });
});

describe("preview deployments must not be indexable", () => {
  it("disallows everything under VERCEL_ENV=preview and differs from production", () => {
    vi.stubEnv("VERCEL_ENV", "production");
    const production = robots();

    vi.stubEnv("VERCEL_ENV", "preview");
    const preview = robots();

    // Must FAIL against origin/main: today robots() ignores VERCEL_ENV.
    expect(preview).not.toEqual(production);

    const rules = ruleList(preview);
    expect(rules.length).toBeGreaterThan(0);
    for (const rule of rules) {
      // "/" is the standard robots.txt "block everything" form.
      const disallow = Array.isArray(rule.disallow)
        ? rule.disallow
        : [rule.disallow];
      expect(disallow).toContain("/");
      // Must not re-advertise public crawlability on a preview host.
      expect(rule.allow).not.toBe("/");
    }
    expect(preview.sitemap).toBeUndefined();
    expect(preview.host).toBeUndefined();
  });

  it("emits X-Robots-Tag: noindex, nofollow when VERCEL_ENV is not production", () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    const response = securityProxy(
      new NextRequest("https://preview.example/about", {
        headers: { host: "preview.example" },
      }),
    );
    expect(response.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");
  });

  it("does not emit X-Robots-Tag on production", () => {
    vi.stubEnv("VERCEL_ENV", "production");
    const response = securityProxy(
      new NextRequest("https://pubmaxxing.com/about", {
        headers: { host: "pubmaxxing.com" },
      }),
    );
    expect(response.headers.get("X-Robots-Tag")).toBeNull();
  });
});
