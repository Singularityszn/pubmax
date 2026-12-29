// The proxy's two guarantees: the canonical-host redirect and the per-request
// nonce CSP. These tests fail if either is dropped or if the CSP is widened.

import { NextRequest } from "next/server";
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { describe, expect, it, vi } from "vitest";

import { GET as readPubPal } from "@/app/api/pub-pal/route";
import {
  CDN_CACHED_DOCUMENT_PATHS,
  CDN_CACHED_DOCUMENT_ROUTES,
  config,
  proxy,
  securityProxy,
} from "@/proxy";

/**
 * The default path is a NONCE route on purpose. `/`, `/map` and `/near` are
 * among the prerendered documents that drop the nonce
 * (captain decisions 2026-08-09 and 2026-09-05), so asserting the strict policy
 * through any of them would assert nothing.
 * `/login` is the identity door: if the nonce ever leaks away from it, sign-in
 * is running under `script-src 'unsafe-inline'`.
 */
function policyFor(path = "/login"): string {
  const response = securityProxy(
    new NextRequest(`https://pubmaxxing.com${path}`, {
      headers: { host: "pubmaxxing.com" },
    }),
  );
  const policy = response.headers.get("Content-Security-Policy");
  expect(policy).toBeTruthy();
  return policy as string;
}

function directive(policy: string, name: string): string | undefined {
  return policy
    .split("; ")
    .find((entry) => entry === name || entry.startsWith(`${name} `));
}

describe("the CSP the proxy actually ships", () => {
  it("admits only the configured loopback Realtime socket during development", () => {
    const sockets = () => (directive(policyFor("/messages"), "connect-src") ?? "")
      .split(/\s+/).filter((source) => source.startsWith("ws:"));
    try {
      vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321");
      vi.stubEnv("NODE_ENV", "development");
      expect(sockets()).toEqual(["ws://127.0.0.1:54321"]);
      vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://localhost.example.test:54321");
      expect(sockets()).toEqual([]);
      vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://localhost:54322");
      expect(sockets()).toEqual(["ws://localhost:54322"]);
      vi.stubEnv("NODE_ENV", "production");
      expect(sockets()).toEqual([]);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("still carries a fresh per-request nonce", () => {
    const first = directive(policyFor(), "script-src");
    const second = directive(policyFor(), "script-src");

    expect(first).toMatch(/'nonce-[A-Za-z0-9+/=]+'/);
    expect(second).toMatch(/'nonce-[A-Za-z0-9+/=]+'/);
    // Fresh per request: a reused nonce is no nonce at all.
    expect(first).not.toBe(second);
  });

  it("never admits data: or blob: into script-src", () => {
    const paths = ["/", "/map", "/tonight", "/today", "/near", "/login", "/pal"];
    const sourcesFor = (path: string) =>
      (directive(policyFor(path), "script-src") ?? "").split(/\s+/).slice(1);
    for (const path of paths) {
      expect(sourcesFor(path), path).not.toContain("data:");
      expect(sourcesFor(path), path).not.toContain("blob:");
    }
    vi.stubEnv("NODE_ENV", "development");
    try {
      for (const path of paths) {
        const sources = sourcesFor(path);
        expect(sources, `development ${path}`).not.toContain("data:");
        expect(sources, `development ${path}`).not.toContain("blob:");
      }
      expect(directive(policyFor("/login"), "script-src")).toContain("'unsafe-eval'");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("keeps object-src, base-uri and frame-ancestors locked down", () => {
    const policy = policyFor();
    expect(directive(policy, "object-src")).toBe("object-src 'none'");
    expect(directive(policy, "base-uri")).toBe("base-uri 'self'");
    expect(directive(policy, "frame-ancestors")).toBe("frame-ancestors 'none'");
  });

  it("keeps the inline styles and blob workers that MapLibre needs", () => {
    const policy = policyFor();
    expect(directive(policy, "style-src")).toContain("'unsafe-inline'");
    expect(directive(policy, "worker-src")).toBe("worker-src 'self' blob:");
  });

  it("lets a page frame nothing but blob:", () => {
    const policy = policyFor();
    // frame-src stays absent, so framing falls through to child-src.
    expect(directive(policy, "frame-src")).toBeUndefined();
    expect(directive(policy, "child-src")).toBe("child-src blob:");
  });

  it("names exact hosts in connect-src, never the whole Supabase namespace", () => {
    const connectSrc = directive(policyFor(), "connect-src") ?? "";
    expect(connectSrc).not.toContain("https://*.supabase.co");
    expect(connectSrc).not.toContain("wss://*.supabase.co");
    expect(connectSrc).toContain("https://tiles.openfreemap.org");
    expect(connectSrc).toContain("wss://api.elevenlabs.io");
    expect(connectSrc).toContain("https://api.elevenlabs.io");
  });

  it("admits every host a landmark photo's redirect chain can land on", () => {
    const imgSrc = directive(policyFor(), "img-src") ?? "";
    // A landmark photo is asked for through Special:FilePath and the browser
    // follows the redirect chain, so every host that chain can land on has to
    // be admitted: a sized file answers from thumb.wikimedia.org and the
    // original from upload.wikimedia.org. A missing hop is a broken image.
    expect(imgSrc).toContain("https://commons.wikimedia.org");
    expect(imgSrc).toContain("https://upload.wikimedia.org");
    expect(imgSrc).toContain("https://thumb.wikimedia.org");
  });
});

// The CDN exception, both halves. It is worth stating what it is: a closed set
// of public, anonymous documents may be prerendered and held by the CDN, which
// a per-request nonce makes impossible, so they take `script-src
// 'unsafe-inline'` instead. The list opened as `/` and `/map` (2026-08-09) and
// widened to the other logged-out pages, such as `/near` (captain
// 2026-09-05, "Widen"), then to `/plan` and `/pal` (product decision
// 2026-10-17). `/tonight` and `/today` left it when Vibes began to read the
// account. What
// must never happen is the exception
// spreading to a route where a session is resolved, a handle is printed, or a
// moderator acts. `__tests__/cdnCachedDocuments.test.ts` holds the page files
// behind the list to `force-static`; this file holds the policy each answers.
describe("the prerendered documents drop the nonce, and only they do", () => {
  // `/plan` and `/pal` joined on 17 Oct 2026 (product decision); their deeper
  // paths, an invite and the chat, stay on the nonce below.
  const CDN_CACHED_EXACT = ["/", "/map", "/near", "/nearby", "/plan", "/pal", "/app-entry", "/about"];
  // One live URL per public SEO route shape (task vercel-f2-seo-cdn,
  // 2026-10-15). They take exactly the policy the exact paths take.
  const CDN_CACHED_SEO = [
    "/historic/the-gun",
    "/borough/haringey",
    "/landmark/big-ben",
    "/drink/guinness",
    // The area pages joined on 2026-10-30, with the floor of 15.
    "/area/piccadilly-soho",
    "/area/clapham/drink/guinness",
    // The named crawl pages joined on 2026-10-30 (captain's call).
    "/routes/victorian-soho",
    "/stations/hornchurch",
  ];
  const CDN_CACHED = [...CDN_CACHED_EXACT, ...CDN_CACHED_SEO];
  // One from each family the decision explicitly keeps strict.
  const NONCED = [
    "/login",
    "/signin",
    // /onboarding answers a document only to a navigation this origin
    // started (the fresh install's own entry), and that document keeps the
    // nonce. __tests__/onboardingWebDocument.test.ts fences who is let in.
    "/onboarding",
    "/social",
    "/tonight",
    "/today",
    "/u/you",
    "/messages",
    "/admin",
    "/admin/community-prices",
    "/plan/0f8b7d2e-3c4a-4b5d-8e6f-1a2b3c4d5e6f",
    "/places",
    "/pal/chat",
    "/map/london",
    "/map/arrival",
    // The SEO families stop at the exact route shape. The index pages read
    // search params, and a deeper path is another route (an OG image).
    "/historic",
    "/borough",
    "/stations",
    "/drink",
    "/area",
    "/area/clapham/drink",
    "/historic/the-gun/opengraph-image",
    "/area/clapham/drink/guinness/opengraph-image",
    "/ledger",
    "/ledger/venue-xjf3n0",
    "/routes",
    "/routes/victorian-soho/extra",
  ];
  // The signed-in surfaces, named apart from the family list above: a route
  // that resolves a session in its document is the one thing the widening may
  // never reach, whatever it would buy.
  const SIGNED_IN = ["/u/you", "/messages", "/admin"];

  it.each(SIGNED_IN)("%s is never a cached document", (path) => {
    expect(CDN_CACHED_DOCUMENT_PATHS.has(path)).toBe(false);
    const scriptSrc = directive(policyFor(path), "script-src") ?? "";
    expect(scriptSrc).toMatch(/'nonce-[A-Za-z0-9+/=]+'/);
    expect(scriptSrc).not.toContain("'unsafe-inline'");
    const response = securityProxy(
      new NextRequest(`https://pubmaxxing.com${path}`, {
        headers: { host: "pubmaxxing.com" },
      }),
    );
    expect(response.headers.get("x-middleware-request-x-nonce")).not.toBeNull();
  });

  it("never lets a route pattern reach a signed-in surface", () => {
    for (const pattern of CDN_CACHED_DOCUMENT_ROUTES) {
      expect(pattern).not.toMatch(/^\/(u|messages|admin|social|onboarding|p)\//);
    }
  });

  it.each(CDN_CACHED)(
    "%s takes 'unsafe-inline' and carries no nonce anywhere",
    (path) => {
      const scriptSrc = directive(policyFor(path), "script-src") ?? "";
      expect(scriptSrc).toContain("'unsafe-inline'");
      expect(scriptSrc).not.toMatch(/'nonce-/);
      // A nonce forwarded to the render would be stamped onto the prerendered
      // HTML and then served to everyone, which is worse than none at all.
      const response = securityProxy(
        new NextRequest(`https://pubmaxxing.com${path}`, {
          headers: { host: "pubmaxxing.com" },
        }),
      );
      expect(response.headers.get("x-middleware-request-x-nonce")).toBeNull();
    },
  );

  it.each(NONCED)("%s keeps a fresh nonce and refuses 'unsafe-inline'", (path) => {
    const scriptSrc = directive(policyFor(path), "script-src") ?? "";
    expect(scriptSrc).toMatch(/'nonce-[A-Za-z0-9+/=]+'/);
    expect(scriptSrc).not.toContain("'unsafe-inline'");
  });
});

describe("the canonical-host redirect", () => {

  it("sends /sign-in to /login and keeps the query", () => {
    const response = securityProxy(
      new NextRequest("https://pubmaxxing.com/sign-in?from=/today", {
        headers: { host: "pubmaxxing.com" },
      }),
    );

    expect(response.status).toBe(308);
    expect(response.headers.get("location")).toBe(
      "https://pubmaxxing.com/login?from=/today",
    );
  });

  it("still passes the canonical host through untouched", () => {
    const response = securityProxy(
      new NextRequest("https://pubmaxxing.com/map", {
        headers: { host: "pubmaxxing.com" },
      }),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
  });
});

describe("the proxy export Next.js actually runs", () => {
  it("hands an /api caller on with no redirect, CSP or CORS header", async () => {
    const urls = [
      "https://pubmax-preview.vercel.app/api/social/access",
      "https://pubmax-preview.vercel.app/api/price-submit",
      "https://pubmax-preview.vercel.app/api/cron/refresh-weather",
      "https://pubmaxxing.com/api/pub-pal",
      "https://pubmaxxing.com/api/version",
      "https://pubmaxxing.com/api",
    ];
    for (const url of urls) {
      const response = await proxy(
        new NextRequest(url, {
          headers: {
            host: new URL(url).host,
            accept: "text/html",
            "sec-fetch-dest": "document",
          },
        }),
      );
      expect(response.status, url).toBe(200);
      expect(response.headers.get("location"), url).toBeNull();
      expect(response.headers.get("x-middleware-next"), url).toBe("1");
      expect(response.headers.get("X-Robots-Tag"), url).toBe("noindex, nofollow");
      expect(response.headers.get("Content-Security-Policy"), url).toBeNull();
      expect(response.headers.get("Access-Control-Allow-Origin"), url).toBeNull();
      expect(response.headers.get("Access-Control-Allow-Credentials"), url).toBeNull();
    }

    const slashed = await proxy(
      new NextRequest("https://pubmaxxing.com/api/price-submit/", {
        headers: { host: "pubmaxxing.com" },
      }),
    );
    expect(slashed.status).toBe(308);
    expect(slashed.headers.get("location")).toBe("https://pubmaxxing.com/api/price-submit");
  });

  it("hands the PostHog relay on untouched", async () => {
    const response = await proxy(new NextRequest("https://pubmaxxing.com/ingest/e"));
    expect(response.status).toBe(200);
    expect(response.headers.get("x-middleware-next")).toBe("1");
    expect(response.headers.get("Content-Security-Policy")).toBeNull();
  });

  // `Purpose: prefetch` (and `Sec-Purpose: prefetch;prerender`) is the
  // BROWSER's word for a document it fetches ahead of a navigation: a
  // <link rel=prefetch> or a speculation-rules prerender from app/layout.tsx
  // (`/social`, `/crawls`, `/borough/*`). That document is the one the reader
  // is then shown, so it needs its CSP and every redirect and gate.
  // Next's own router prefetch is `next-router-prefetch`, an RSC fetch.
  const BROWSER_PREFETCH_HEADERS: Array<Record<string, string>> = [
    { purpose: "prefetch" },
    { "sec-purpose": "prefetch;prerender" },
    { "sec-purpose": "prefetch" },
  ];

  it.each(BROWSER_PREFETCH_HEADERS)(
    "runs on a browser document prefetch or prerender (%o)",
    (purposeHeaders) => {
      for (const path of ["/social", "/crawls", "/borough/camden", "/login"]) {
        expect(
          unstable_doesMiddlewareMatch({
            config,
            url: `https://pubmaxxing.com${path}`,
            headers: { accept: "text/html,application/xhtml+xml", ...purposeHeaders },
          }),
          path,
        ).toBe(true);
      }
    },
  );

  it.each(BROWSER_PREFETCH_HEADERS)(
    "ships the nonce CSP to a browser document prefetch or prerender (%o)",
    (purposeHeaders) => {
      const response = securityProxy(
        new NextRequest("https://pubmaxxing.com/social", {
          headers: {
            host: "pubmaxxing.com",
            accept: "text/html,application/xhtml+xml",
            ...purposeHeaders,
          },
        }),
      );
      const policy = response.headers.get("Content-Security-Policy") ?? "";
      expect(directive(policy, "script-src")).toMatch(/'nonce-[^']+'/);
    },
  );
});

describe("API auth and public headers", () => {
  it("rejects an anonymous call to a route that requires a session", async () => {
    const response = await readPubPal(new Request("https://pubmaxxing.com/api/pub-pal"));

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toMatchObject({ code: "AUTH_REQUIRED" });
    expect(response.headers.get("Cache-Control")).toContain("no-store");
    expect(response.headers.get("Access-Control-Allow-Origin")).toBeNull();
  });
});
