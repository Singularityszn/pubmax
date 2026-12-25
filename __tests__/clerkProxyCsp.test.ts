// The proxy's two survival guarantees, now that Clerk is composed into it.
//
// Clerk's quickstart tells you to CREATE proxy.ts with clerkMiddleware(). This
// repository already had one, carrying the canonical-host redirect and a
// per-request nonce CSP. Both are load-bearing, and both are easy to lose in a
// Clerk upgrade that follows the quickstart literally. These tests fail loudly
// if either is dropped, and they fail if the CSP is widened to buy Clerk its
// origins the lazy way.

import { NextRequest, type NextFetchEvent } from "next/server";
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  CLERK_ABUSE_PROTECTION_ORIGIN,
  CLERK_BOT_PROTECTION_ORIGIN,
  CLERK_IMAGE_ORIGIN,
  clerkCspSources,
  clerkFrontendApiOrigin,
  isClerkConfigured,
  isClerkMiddlewareConfigured,
} from "@/lib/clerkIdentity";
import { GET as readPubPal } from "@/app/api/pub-pal/route";
import {
  CDN_CACHED_DOCUMENT_PATHS,
  CDN_CACHED_DOCUMENT_ROUTES,
  config,
  securityProxy,
} from "@/proxy";

/**
 * The captain's development instance key. It is a PUBLISHABLE key, so it is
 * safe in the repository — that is the whole point of the pk_/sk_ split. The
 * secret key is never read here, and never committed anywhere.
 */
const PUBLISHABLE_KEY = "pk_test_cmFyZS10cm91dC0yOS5jbGVyay5hY2NvdW50cy5kZXYk";
const FRONTEND_API = "https://rare-trout-29.clerk.accounts.dev";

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

describe("Clerk publishable key decoding", () => {
  it("opens Clerk only for a real publishable key", () => {
    // Without this gate, @clerk/nextjs keyless mode can embed an sk_test_*
    // secretKey into RSC/HTML on routes that never asked for Clerk.
    expect(isClerkConfigured(undefined)).toBe(false);
    expect(isClerkConfigured(PUBLISHABLE_KEY)).toBe(true);
  });

  it("decodes with atob when Buffer is absent (browser path)", () => {
    // The client gate calls clerkFrontendApiOrigin during render. A Buffer-only
    // decode returns null in the browser and hides every Clerk control.
    const realBuffer = globalThis.Buffer;
    // @ts-expect-error intentional temporary deletion for the browser path
    delete globalThis.Buffer;
    try {
      expect(typeof globalThis.Buffer).toBe("undefined");
      expect(clerkFrontendApiOrigin(PUBLISHABLE_KEY)).toBe(FRONTEND_API);
      expect(isClerkConfigured(PUBLISHABLE_KEY)).toBe(true);
    } finally {
      globalThis.Buffer = realBuffer;
    }
  });

  it("treats a live key the same way", () => {
    const liveKey = `pk_live_${Buffer.from("clerk.pubmaxxing.com$").toString("base64")}`;
    expect(clerkFrontendApiOrigin(liveKey)).toBe("https://clerk.pubmaxxing.com");
  });

  it.each([
    ["an empty value", ""],
    ["an undefined value", undefined],
    ["a secret key", "sk_test_abcdef"],
    ["a key with no recognised prefix", "cmFyZS10cm91dC0yOS5jbGVyay5hY2NvdW50cy5kZXYk"],
    ["a payload missing its $ terminator", `pk_test_${Buffer.from("evil.example").toString("base64")}`],
    ["a payload carrying a scheme", `pk_test_${Buffer.from("https://evil.example$").toString("base64")}`],
    ["a payload carrying a path", `pk_test_${Buffer.from("evil.example/x$").toString("base64")}`],
    ["a payload carrying a port", `pk_test_${Buffer.from("evil.example:8443$").toString("base64")}`],
    ["a payload carrying a wildcard", `pk_test_${Buffer.from("*.example.com$").toString("base64")}`],
    ["a payload carrying a space", `pk_test_${Buffer.from("evil.example 'unsafe-inline'$").toString("base64")}`],
  ])("fails closed on %s", (_label, key) => {
    expect(clerkFrontendApiOrigin(key)).toBeNull();
    expect(isClerkConfigured(key)).toBe(false);
    // Nothing reaches the policy from a value we refused to trust.
    const sources = clerkCspSources(key);
    expect([
      ...sources.script,
      ...sources.connect,
      ...sources.img,
      ...sources.frame,
    ]).toEqual([]);
  });
});

describe("Clerk CSP sources", () => {
  const sources = clerkCspSources(PUBLISHABLE_KEY);

  it("admits the exact Clerk origins and nothing broader", () => {
    expect(sources.script).toEqual([
      FRONTEND_API,
      CLERK_BOT_PROTECTION_ORIGIN,
      CLERK_ABUSE_PROTECTION_ORIGIN,
    ]);
    expect(sources.connect).toEqual([FRONTEND_API, CLERK_ABUSE_PROTECTION_ORIGIN]);
    expect(sources.img).toEqual([CLERK_IMAGE_ORIGIN]);
    expect(sources.frame).toEqual([
      CLERK_BOT_PROTECTION_ORIGIN,
      CLERK_ABUSE_PROTECTION_ORIGIN,
    ]);
  });
});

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
  const CDN_CACHED_EXACT = ["/", "/map", "/near", "/nearby", "/plan", "/pal", "/app-entry"];
  // One live URL per public SEO route shape (task vercel-f2-seo-cdn,
  // 2026-10-15). They take exactly the policy the exact paths take.
  const CDN_CACHED_SEO = [
    "/historic/the-gun",
    "/borough/haringey",
    "/landmark/big-ben",
    // The Ledger joined on 2026-10-17 (option a): the document holds the pub's
    // bundled facts, and the logbook and Family Table load after it.
    "/ledger/venue-xjf3n0",
    "/drink/guinness",
    // The area pages joined on 2026-10-30, with the floor of 15.
    "/area/piccadilly-soho",
    "/area/clapham/drink/guinness",
    // The named crawl pages joined on 2026-10-30 (captain's call).
    "/routes/victorian-soho",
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
    "/drink",
    "/area",
    "/area/clapham/drink",
    "/historic/the-gun/opengraph-image",
    "/area/clapham/drink/guinness/opengraph-image",
    "/ledger",
    "/ledger/venue-xjf3n0/extra",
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

describe("the CSP once a Clerk key is configured", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY", PUBLISHABLE_KEY);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("admits Clerk into script-src while keeping the nonce and refusing 'unsafe-inline'", () => {
    const scriptSrc = directive(policyFor(), "script-src") ?? "";

    expect(scriptSrc).toContain(FRONTEND_API);
    expect(scriptSrc).toContain(CLERK_BOT_PROTECTION_ORIGIN);
    expect(scriptSrc).toContain(CLERK_ABUSE_PROTECTION_ORIGIN);
    // The two guarantees Clerk must not be allowed to buy its way out of.
    expect(scriptSrc).toMatch(/'nonce-[A-Za-z0-9+/=]+'/);
    expect(scriptSrc).not.toContain("'unsafe-inline'");
    // The pre-existing sources are still there.
    expect(scriptSrc).toContain("'self'");
    expect(scriptSrc.split(/\s+/).slice(1)).not.toContain("blob:");
    expect(scriptSrc.split(/\s+/).slice(1)).not.toContain("data:");
    expect(scriptSrc).toContain("https://va.vercel-scripts.com");
  });

  it("admits Clerk into connect-src without disturbing Supabase or the tiles", () => {
    const connectSrc = directive(policyFor(), "connect-src") ?? "";

    expect(connectSrc).toContain(FRONTEND_API);
    expect(connectSrc).toContain(CLERK_ABUSE_PROTECTION_ORIGIN);
    // Supabase is pinned to the configured project host, not the whole tenant namespace.
    expect(connectSrc).not.toContain("https://*.supabase.co");
    expect(connectSrc).not.toContain("wss://*.supabase.co");
    expect(connectSrc).toContain("https://tiles.openfreemap.org");
    expect(connectSrc).toContain("wss://api.elevenlabs.io");
    expect(connectSrc).toContain("https://api.elevenlabs.io");
  });
});

describe("the canonical-host redirect survives the Clerk composition", () => {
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

describe("the middleware gate needs BOTH keys", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("treats a development publishable key as unconfigured on production deploys", () => {
    vi.stubEnv("NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY", PUBLISHABLE_KEY);
    vi.stubEnv("CLERK_SECRET_KEY", "sk_test_not_a_real_key");
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("VERCEL_ENV", "production");

    expect(isClerkConfigured()).toBe(false);
    expect(isClerkMiddlewareConfigured()).toBe(false);
  });

  it("exports the unwrapped document proxy and serves pages when the secret is missing", async () => {
    // The boolean gate above is necessary but not enough: the ship risk is that
    // proxy.ts still calls clerkMiddleware() at module load and that throw
    // becomes a site-wide 500. Re-import under a half-configured env and drive
    // the named export Next actually runs, so a future refactor that "knows"
    // isClerkMiddlewareConfigured but still constructs clerkMiddleware cannot
    // pass.
    vi.stubEnv("NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY", PUBLISHABLE_KEY);
    vi.stubEnv("CLERK_SECRET_KEY", "");
    vi.resetModules();

    const mod = await import("@/proxy");
    // Identity equality is the contract: half-configured deploys must not wrap
    // the document proxy in clerkMiddleware (whose type would also demand a
    // second NextFetchEvent argument Next never passes in our unit tests).
    expect(mod.proxy).toBe(mod.documentProxy);

    const response = mod.securityProxy(
      new NextRequest("https://pubmaxxing.com/map", {
        headers: { host: "pubmaxxing.com" },
      }),
    );

    expect(response).toBeInstanceOf(Response);
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Security-Policy")).toContain("script-src");
  });

  it("sends every /api caller straight to the security proxy", async () => {
    vi.stubEnv("NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY", PUBLISHABLE_KEY);
    vi.stubEnv("CLERK_SECRET_KEY", "sk_test_not_a_real_key");
    vi.resetModules();
    const clerkProxy = vi.fn((request: NextRequest) => {
      void request;
      return new Response(null, { status: 418 });
    });
    vi.doMock("@clerk/nextjs/server", () => ({
      clerkMiddleware: vi.fn(() => clerkProxy),
    }));

    try {
      const mod = await import("@/proxy");
      const event = {} as NextFetchEvent;
      const urls = [
        "https://pubmax-preview.vercel.app/api/social/access",
        "https://pubmax-preview.vercel.app/api/price-submit",
        "https://pubmax-preview.vercel.app/api/cron/refresh-weather",
        "https://pubmaxxing.com/api/pub-pal",
        "https://pubmaxxing.com/api/version",
        "https://pubmaxxing.com/api",
      ];
      for (const url of urls) {
        const response = await mod.proxy(
          new NextRequest(url, {
            headers: {
              host: new URL(url).host,
              accept: "text/html",
              "sec-fetch-dest": "document",
            },
          }),
          event,
        );
        if (!(response instanceof Response)) throw new Error("proxy returned no response");
        expect(response.status, url).toBe(200);
        expect(response.headers.get("location"), url).toBeNull();
        expect(response.headers.get("x-middleware-next"), url).toBe("1");
        expect(response.headers.get("X-Robots-Tag"), url).toBe("noindex, nofollow");
        expect(response.headers.get("Content-Security-Policy"), url).toBeNull();
        expect(response.headers.get("Access-Control-Allow-Origin"), url).toBeNull();
        expect(response.headers.get("Access-Control-Allow-Credentials"), url).toBeNull();
      }

      const slashed = await mod.proxy(
        new NextRequest("https://pubmaxxing.com/api/price-submit/", {
          headers: { host: "pubmaxxing.com" },
        }),
        event,
      );
      if (!(slashed instanceof Response)) throw new Error("proxy returned no response");
      expect(slashed.status).toBe(308);
      expect(slashed.headers.get("location")).toBe("https://pubmaxxing.com/api/price-submit");
      expect(clerkProxy).not.toHaveBeenCalled();
    } finally {
      vi.doUnmock("@clerk/nextjs/server");
      vi.resetModules();
    }
  });
});

describe("the proxy export Next.js actually runs", () => {
  it("matches Clerk's own frontend API path", () => {
    expect(config.matcher).toContainEqual({ source: "/__clerk/:path*" });
    expect(
      unstable_doesMiddlewareMatch({
        config,
        url: "https://pubmaxxing.com/__clerk/v1/environment",
      }),
    ).toBe(true);
  });

  // `Purpose: prefetch` (and `Sec-Purpose: prefetch;prerender`) is the
  // BROWSER's word for a document it fetches ahead of a navigation: a
  // <link rel=prefetch> or a speculation-rules prerender from app/layout.tsx
  // (`/social`, `/crawls`, `/borough/*`). That document is the one the reader
  // is then shown, so it needs its CSP, Clerk and every redirect and gate.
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

describe("API auth and public headers survive the Clerk narrowing", () => {
  it("rejects an anonymous call to a route that requires a session", async () => {
    const response = await readPubPal(new Request("https://pubmaxxing.com/api/pub-pal"));

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toMatchObject({ code: "AUTH_REQUIRED" });
    expect(response.headers.get("Cache-Control")).toContain("no-store");
    expect(response.headers.get("Access-Control-Allow-Origin")).toBeNull();
  });
});
