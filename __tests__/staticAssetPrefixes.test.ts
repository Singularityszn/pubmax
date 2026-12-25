// THE STATIC ASSET PREFIXES ARE A CONTRACT, AND THIS IS BOTH HALVES OF IT.
//
// Under the Wayfinder map (#1423), issue #1425 found that every request under
// /data ran proxy.ts as a Node function because the matcher did not exclude it,
// CDN hit included: two consecutive `x-vercel-cache: HIT` responses for one
// static file carried different CSP nonces, and a cached copy cannot mint a
// nonce. The 500 GrokBot saw on an 82 KB uk_base pack was that function
// failing in front of a healthy file.
//
// Excluding a prefix is cheap to write and expensive to get wrong in one
// direction: a prefix that ALSO names an app route would strip the per-request
// nonce off a rendered document, which is the contract
// docs/PERFORMANCE_BUDGETS.md says no route but `/` and `/map` may lose. So the
// list is fenced from both sides here.

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// Next's own runtime exposes AsyncLocalStorage before the config tester loads.
import "next/dist/server/node-environment-baseline";
import {
  getRewrittenUrl,
  unstable_doesMiddlewareMatch,
  unstable_getResponseFromNextConfig,
} from "next/experimental/testing/server";
import { describe, expect, it } from "vitest";

import {
  STATIC_ASSET_PREFIXES,
  isStaticAssetFile,
} from "@/lib/staticAssetPrefixes.mjs";
// @ts-expect-error -- no declaration file for the JS config module.
import configure from "@/next.config.mjs";
import { config } from "@/proxy";

const ROOT = process.cwd();

/**
 * The paths this repository actually HOLDS, read from the commit rather than
 * from the working tree. A fresh `npm ci` checkout is what CI runs the unit
 * suite on, so the working tree is the wrong witness: it also carries every
 * build artifact and every ignored file a developer happens to have lying
 * about, which is how `public/vendor/` passed here for weeks while being
 * absent everywhere the check mattered.
 */
function committedPathsAtHead(): Set<string> {
  return new Set(
    execFileSync("git", ["ls-tree", "-r", "--name-only", "HEAD"], {
      cwd: ROOT,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    })
      .split("\n")
      .filter(Boolean),
  );
}

const COMMITTED_PATHS = committedPathsAtHead();

describe("static asset prefixes", () => {

  it("keeps every static prefix out of the proxy on the canonical host", () => {
    for (const prefix of STATIC_ASSET_PREFIXES) {
      expect(
        unstable_doesMiddlewareMatch({
          config,
          url: `https://pubmaxxing.com/${prefix}/anything.json`,
        }),
      ).toBe(false);
    }
    expect(
      unstable_doesMiddlewareMatch({
        config,
        url: "https://pubmaxxing.com/data/uk_base/packs/10147e7012acbc91/51.50_-0.25.json",
      }),
    ).toBe(false);
  });

  // F1 of the Vercel insights read (15 Oct 2026): live headers carried a fresh
  // nonce on `/theme-init.js?v=splash-1`, so a Node function ran in front of a
  // file the CDN held, before first paint. Every committed file at the root of
  // public/, and the mascot art under public/pal/, stays off the proxy.
  it("keeps every root public file and the /pal art off the proxy", () => {
    const rootFiles = [...COMMITTED_PATHS]
      .filter((path) => /^public\/[^/]+$/.test(path))
      .map((path) => path.slice("public".length));
    expect(rootFiles).toContain("/theme-init.js");
    expect(rootFiles).toContain("/map-first-paint-init.js");
    const proxied = [
      ...rootFiles,
      "/theme-init.js?v=splash-1",
      "/map-first-paint-init.js?v=splash-1",
      "/pal/pal-wave.webp",
      "/robots.txt",
    ].filter((path) =>
      unstable_doesMiddlewareMatch({
        config,
        url: `https://pubmaxxing.com${path}`,
      }),
    );
    // offline.html is a document the service worker serves, so it keeps its
    // nonce; it is the one root file the list leaves out on purpose.
    expect(proxied).toEqual(["/offline.html"]);
  });

  // Codex review on #2103: `/u/foo.png` normalises to the handle `foopng` and
  // renders a real profile. An extension proves a file only where the files
  // live, so every nested dynamic page keeps the proxy and its nonce.
  it("never lets an extension take a dynamic page off the proxy", () => {
    for (const path of [
      "/u/foo.png",
      "/u/foo.js",
      "/p/abc.json",
      "/pub/the-bell.svg",
      "/crawls/soho.txt",
      "/pal/chat/x.webp",
    ]) {
      expect(
        unstable_doesMiddlewareMatch({ config, url: `https://pubmaxxing.com${path}` }),
        path,
      ).toBe(true);
      expect(isStaticAssetFile(path), path).toBe(false);
    }
  });

  // The CDN documents (`/`, `/map`, `/near`, `/plan`, `/pal`) are the one deliberate exception, and
  // __tests__/cdnDocumentEdge.test.ts owns it.
  it("still runs the proxy on every nonced document, /pal/chat included", () => {
    for (const path of [
      "/pal/chat",
      "/login",
      "/places",
      "/u/you",
      "/offline.html",
      "/map/london",
    ]) {
      expect(
        unstable_doesMiddlewareMatch({
          config,
          url: `https://pubmaxxing.com${path}`,
        }),
      ).toBe(true);
    }
  });

  // The legacy Llandudno generation moved OUT of proxy.ts with the rest of
  // /data. It has to still be answered, so it is a build-time rewrite now.
  it("answers the legacy UK base generation by a routing rewrite, not a function", async () => {
    const manifest = JSON.parse(
      readFileSync(join(ROOT, "public", "data", "uk_base", "manifest.json"), "utf8"),
    ) as { urlPrefix: string };
    const legacy = "https://pubmaxxing.com/data/uk_base/packs/e229e760f3e7a2fd/53.30_-3.85.json";

    const response = await unstable_getResponseFromNextConfig({ url: legacy, nextConfig: configure });

    expect(getRewrittenUrl(response)).toBe(`https://pubmaxxing.com${manifest.urlPrefix}53.30_-3.85.json`);
    expect(unstable_doesMiddlewareMatch({ config, url: legacy })).toBe(false);
  });
});
