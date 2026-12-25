// Every /api route runs the proxy, which hands it on untouched.
//
// Each route owns its own auth check, so nothing may answer before the
// trailing-slash 308, the store refusal or the route itself.
//
// proxyCsp.test.ts pins that rule on a handful of sample paths. This file
// pins it on every route handler that exists, so a predicate that drops one
// prefix, or a new route that falls outside the matcher, fails here by name.

import { NextRequest } from "next/server";
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";

import { config, proxy } from "@/proxy";

const API_ROOT = join(process.cwd(), "app/api");
const HOSTS = ["pubmaxxing.com", "pubmax-preview.vercel.app"] as const;

function routeFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return entry.name.startsWith("_") ? [] : routeFiles(path);
    return /^route\.(ts|tsx)$/.test(entry.name) ? [path] : [];
  });
}

// One concrete request path per URL shape the route answers. A dynamic
// segment takes a sample value, a catch-all takes two segments, and an
// optional catch-all takes both its empty and its filled form. A route group
// adds nothing to the URL.
function samplePaths(file: string): string[] {
  const segments = relative(API_ROOT, file).split(sep).slice(0, -1);
  let paths = ["/api"];
  for (const segment of segments) {
    if (/^\(.+\)$/.test(segment)) continue;
    const optionalCatchAll = /^\[\[\.\.\..+\]\]$/.test(segment);
    const values = optionalCatchAll
      ? ["", "/sample/deeper"]
      : /^\[\.\.\..+\]$/.test(segment)
        ? ["/sample/deeper"]
        : /^\[.+\]$/.test(segment)
          ? ["/sample"]
          : [`/${segment}`];
    paths = paths.flatMap((path) => values.map((value) => `${path}${value}`));
  }
  return paths;
}

const ROUTES = routeFiles(API_ROOT).map((file) => ({
  file: relative(process.cwd(), file),
  paths: samplePaths(file),
}));
const PATHS = [...new Set(ROUTES.flatMap((route) => route.paths))].sort();

describe("the /api route inventory", () => {
  it("finds every route handler, including the catch-all", () => {
    expect(ROUTES.length).toBeGreaterThan(150);
    expect(PATHS).toContain("/api");
    expect(PATHS).toContain("/api/sample/deeper");
    expect(PATHS).toContain("/api/version");
    expect(PATHS).toContain("/api/cron/freshness-audit");
  });
});

describe("the proxy matcher runs on every /api route", () => {
  it.each(HOSTS)("matches every route on %s, prefetch or not", (host) => {
    const missed = PATHS.flatMap((path) => {
      const url = `https://${host}${path}`;
      return [
        unstable_doesMiddlewareMatch({ config, url }) ? [] : [path],
        unstable_doesMiddlewareMatch({
          config,
          url,
          headers: { "next-router-prefetch": "1", purpose: "prefetch" },
        })
          ? []
          : [`${path} (prefetch)`],
      ].flat();
    });
    expect(missed).toEqual([]);
  });
});

describe("the proxy on API and image optimiser requests", () => {
  it("refuses every API source at the optimiser but passes ordinary local images", async () => {
    const cases = [
      ["/api/cover/profile-id/generation-one", 400],
      ["/api/%63over/profile-id/generation-one", 400],
      ["/api%2Fcover%2Fprofile-id%2Fgeneration-one", 400],
      ["/brand/../api/cover/profile-id/generation-one", 400],
      ["https://pubmaxxing.com/api/cover/profile-id/generation-one", 400],
      ["/api/avatar/profile-id/generation-one", 400],
      ["/api/venue-photo/venue-id/photo-id", 400],
      ["/api/drink-wall-photo/photo-id", 400],
      ["/%61pi/venue-photo/venue-id/photo-id", 400],
      ["/api", 400],
      ["/brand/icon-192.png", 200],
      ["/landing/hero-thames.jpg", 200],
      ["/apiary.png", 200],
    ] as const;

    for (const host of HOSTS) {
      for (const prefetch of [false, true]) {
        for (const [source, status] of cases) {
          const url = new URL(`https://${host}/_next/image`);
          url.search = new URLSearchParams({ url: source, w: "640", q: "75" }).toString();
          const headers: Record<string, string> = { host };
          if (prefetch) headers["next-router-prefetch"] = "1";
          expect(unstable_doesMiddlewareMatch({ config, url: url.href, headers })).toBe(true);
          const response = await proxy(new NextRequest(url, { headers }));
          expect(response.status, source).toBe(status);
          expect(response.headers.get("x-middleware-next"), source).toBe(status === 200 ? "1" : null);
          if (status === 400) expect(response.headers.get("cache-control")).toBe("private, no-store");
        }
      }
    }
  });

  it.each(HOSTS)("hands every route on %s to its handler", async (host) => {
    const wrong: string[] = [];
    for (const path of PATHS) {
      for (const method of ["GET", "POST"] as const) {
        const response = await proxy(
          new NextRequest(`https://${host}${path}`, {
            method,
            headers: { host, accept: "text/html", "sec-fetch-dest": "document" },
          }),
        );
        if (
          response.status !== 200 ||
          response.headers.get("x-middleware-next") !== "1" ||
          response.headers.get("location") !== null ||
          response.headers.get("Content-Security-Policy") !== null
        ) {
          wrong.push(`${method} ${path}`);
        }
      }
    }
    expect(wrong).toEqual([]);
  });
});
