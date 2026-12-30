import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { NextConfig } from "next";
import { getPathMatch } from "next/dist/shared/lib/router/utils/path-match";
import { prepareDestination } from "next/dist/shared/lib/router/utils/prepare-destination";
import { describe, expect, it } from "vitest";

// next.config.mjs is plain ESM with no declaration file: it is the file Next
// itself loads, so it is read here through its own type rather than mirrored.
// next.config.mjs is plain JS with no type declaration; import it and pin the
// shape locally so the test stays typed without a bespoke .d.ts.
// @ts-expect-error -- no declaration file for the JS config module.
import nextConfigModule from "@/next.config.mjs";

const nextConfig = nextConfigModule("phase-production-server") as NextConfig;

const ROOT = process.cwd();
const ACTIVE_MANIFEST = JSON.parse(
  readFileSync(join(ROOT, "public", "data", "uk_base", "manifest.json"), "utf8"),
) as { urlPrefix: string };

// Llandudno's pack was rebuilt under a new content-addressed generation and the
// old shard URLs went with it (#1015), so a browser holding a stale manifest
// asks for files that no longer exist. That compatibility used to be a
// NextResponse.rewrite in proxy.ts, which meant it - and every other /data
// request behind the same matcher - paid a Node function in front of the CDN
// (#1425). It is a routing rule with no per-request input, so it is a
// build-time rewrite now and the packs stay on the edge.
describe("UK base generation compatibility", () => {
  it.each(["e229e760f3e7a2fd", "ac5c2f9df58b1e55", "ff603943b50329e4", "1312bc897c8c1f9c", "b327d17973dcb3bb", "600fed511fff5f62"])("rewrites requests for generation %s to active shards", async (generation) => {
    const activeGeneration =
      ACTIVE_MANIFEST.urlPrefix.match(/packs\/([a-f0-9]{16})\//)?.[1] ?? "";
    expect(activeGeneration).toMatch(/^[a-f0-9]{16}$/);

    const rewrites = await nextConfig.rewrites!();
    if (Array.isArray(rewrites)) throw new Error("rewrites() lost its phases");
    const rule = (rewrites.beforeFiles ?? []).find((entry) =>
      entry.source.startsWith(`/data/uk_base/packs/${generation}/`),
    );

    expect(rule).toBeDefined();
    const match = getPathMatch(rule!.source);
    for (const shard of ["53.25_-4.00.json", "51.50_0.25.json", "53.50_-2.25.json"]) {
      const params = match(`/data/uk_base/packs/${generation}/${shard}`);
      expect(params).toBeTruthy();
      if (!params) throw new Error("Legacy shard did not match");
      const result = prepareDestination({
        destination: rule!.destination,
        params,
        query: {},
        appendParamsToQuery: false,
      });
      expect(result.newUrl).toBe(`/data/uk_base/packs/${activeGeneration}/${shard}`);
    }
    expect(match(`/data/uk_base/packs/${generation}/../../../secret.json`)).toBe(false);
    expect(match(`/data/uk_base/packs/${generation}/53.25_-4.00.json/../x`)).toBe(false);
  });
});

it("keeps source rows off the public file server while leaving map inputs alone", async () => {
  const rules = await nextConfig.rewrites!();
  if (Array.isArray(rules)) throw new Error("Missing beforeFiles rules");
  const headers = await nextConfig.headers!();
  const hidden = (file: string) => rules.beforeFiles?.some((rule) =>
    rule.destination === "/_unrouted" && !rule.has && getPathMatch(rule.source)(`/data/${file}`),
  );
  for (const file of [
    "pint_prices_app_dataset.json", "uk_prices/rows.json", "ie_prices/rows.json", "spoonme/rows.json",
    "food_price_updates/latest.json", "drink_price_updates/prices_20261013.json",
    "pint_index_snapshot.json", "pint_index/2026-06.json", "pint_index/2026-11.json",
    "last_orders/london_prices.json", "price_history/london.json",
  ]) {
    expect(hidden(file), file).toBe(true);
    const cacheRules = headers.filter((entry) => !entry.has && getPathMatch(entry.source)(`/data/${file}`))
      .flatMap((entry) => entry.headers).filter((header) => header.key.toLowerCase() === "cache-control");
    expect(cacheRules.at(-1)?.value, file).toBe("no-store");
  }
  for (const file of [
    "venues_slim.json", "map-search-index.json", "uk_prices/listed_coverage.json", "spoonme/map.json",
    "last_orders/london_hours.json", "uk_base/manifest.json",
  ]) expect(hidden(file), file).toBe(false);
});
