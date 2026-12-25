// TWO GOVERNANCE TABLES, ONE ANSWER, AND THE NARROWER ONE BINDS.
//
// `data/price_sources.json` is the allowlist the refresh scripts read.
// `lib/harvest/sourcePolicy.ts` is the permission table the harvest reads. They
// disagreed in production: the allowlist marked Nicholson's permissible while
// sourcePolicy refused the Mitchells & Butlers estate on `robots-unreadable`,
// and 1,914 Nicholson's rows shipped on the refused side of that contradiction.
//
// Nothing reconciles two tables by remembering to. This does it on every run.

import { expandUkPriceBundleRows } from "@/lib/ukPriceBundleStorage";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import {
  HARVEST_SOURCES,
  isRefusedOnPermission,
} from "@/lib/harvest/sourcePolicy";

const ROOT = join(__dirname, "..");

type PriceSource = {
  id: string;
  label: string;
  url: string;
  kind: string;
  permissible?: boolean;
  licence?: string;
  notes?: string;
};

const priceSources = JSON.parse(
  readFileSync(join(ROOT, "data/price_sources.json"), "utf8"),
) as { sources: PriceSource[]; drinkSources: PriceSource[] };

const hostOf = (url: string): string | null => {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
};

/** Hosts sourcePolicy says we may not read at all. */
const refusedHosts = new Set(
  HARVEST_SOURCES.filter(isRefusedOnPermission)
    .map((source) => hostOf(source.url))
    .filter((host): host is string => host !== null),
);

const allPriceSources = [...priceSources.sources, ...priceSources.drinkSources];

describe("the two price governance tables", () => {
  it("never marks a host permissible that sourcePolicy refuses on permission", () => {
    for (const source of allPriceSources) {
      const host = hostOf(source.url);
      if (!host) continue;
      const refused = [...refusedHosts].some(
        (denied) => host === denied || host.endsWith(`.${denied}`),
      );
      if (!refused) continue;
      expect(
        source.permissible === false,
        `${source.id} (${host}) is refused by sourcePolicy and must not be permissible here`,
      ).toBe(true);
    }
  });

  it("keeps rows from a refused host out of every published update snapshot and bundle", () => {
    const refusedHost = (url: string | undefined) => {
      const host = hostOf(url ?? "");
      return host !== null && [...refusedHosts].some((denied) => host === denied || host.endsWith(`.${denied}`));
    };
    const updatesDir = join(ROOT, "public/data/drink_price_updates");
    const updateFiles = readdirSync(updatesDir).filter((file) => file.endsWith(".json"));
    const refusedUpdateRows = updateFiles.flatMap((file) => {
      const payload = JSON.parse(readFileSync(join(updatesDir, file), "utf8")) as {
        updates?: Array<{ source?: { url?: string } }>;
      };
      return (payload.updates ?? []).filter((row) => refusedHost(row.source?.url));
    });
    const bundle = expandUkPriceBundleRows(JSON.parse(
      readFileSync(join(ROOT, "public/data/uk_prices/rows.json"), "utf8"),
    )) as Array<{ sourceUrl?: string }>;

    expect(refusedHosts.size).toBeGreaterThan(0);
    expect(refusedUpdateRows).toHaveLength(0);
    expect(bundle.filter((row) => refusedHost(row.sourceUrl))).toHaveLength(0);
  });
});
