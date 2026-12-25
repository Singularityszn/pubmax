// THE FRESHNESS SPINE MUST SHIP WITH ITS ARTIFACTS.
//
// Both freshness readers resolve each dataset's artifact by a path taken from
// data/freshness_registry.json and joined to process.cwd() at request time. Next
// only traces paths it can see statically, so it traces none of these, and which
// files land in a given serverless function is then an accident of how Vercel
// grouped the routes into lambdas. /api/freshness was grouped with routes that do
// statically read those files and worked; /api/cron/freshness-audit, isolated into
// its own function by `maxDuration`, shipped with no artifacts at all and reported
// every field-stamped feed as "unknown" every morning for weeks.
//
// So next.config.mjs declares them, derived from the registry rather than
// hand-copied. This fence pins that: add a FIELD-stamped dataset, or a declared
// row PACK, and it is traced into both functions, or this test fails.
//
// Those two are the whole list, because they are exactly the list a reader opens
// (lib/freshness.ts datasetOpensArtifact): a bare literal stamp is answered from
// the registry and an unstamped dataset is never dated, so tracing either would
// ship megabytes (pint_prices alone is ~7 MB) into both functions to be parsed by
// nobody — the bloat that ruled out a glob. A pack is the exception on purpose:
// its rows ARE the finding, so leaving it untraced makes an empty-pack alert
// unreachable in production and the feed reads fresh forever.

import { execFileSync } from "node:child_process";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import registry from "@/data/freshness_registry.json";
import { VENUE_ALIASES_TRACING_INCLUDES } from "@/lib/venueAliasesFile.mjs";

const FRESHNESS_ROUTES = ["/api/freshness", "/api/cron/freshness-audit"] as const;

type RegistryDataset = (typeof registry.datasets)[number] & { pack?: boolean };

const opensArtifact = (d: RegistryDataset) => d.stamp?.kind === "field" || d.pack === true;

const readArtifacts = (registry.datasets as RegistryDataset[])
  .filter(opensArtifact)
  .map((d) => d.artifact)
  .filter((a): a is string => typeof a === "string");

// /api/freshness counts corroborated community prices, which groups each row
// under the id its venue carries now through lib/venueAliases.ts, so the alias
// maps ship with the freshness functions too.
const aliasArtifacts = new Set<string>(VENUE_ALIASES_TRACING_INCLUDES);

const unreadArtifacts = (registry.datasets as RegistryDataset[])
  .filter((d) => !opensArtifact(d))
  .map((d) => d.artifact)
  .filter((a): a is string => typeof a === "string");

// next.config.mjs is plain JS the app never type-checks, so it is loaded the way
// Next itself loads it (evaluated in Node) rather than imported. That also proves
// the config still evaluates, which a static read of the file would not.
function tracingIncludes(): Record<string, string[]> {
  const root = join(__dirname, "..");
  const out = execFileSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      "const m = await import(process.argv[1]);" +
        "console.log(JSON.stringify(m.default('phase-production-build').outputFileTracingIncludes ?? null));",
      join(root, "next.config.mjs"),
    ],
    { cwd: root, encoding: "utf8" },
  );
  return JSON.parse(out) as Record<string, string[]>;
}

describe("freshness artifact tracing", () => {
  const includes = tracingIncludes();

  it("traces nothing a reader never opens, so the function stays small", () => {
    const needed = new Set([...readArtifacts.map((a) => `./${a}`), ...aliasArtifacts]);
    expect(unreadArtifacts.length).toBeGreaterThan(0);
    for (const route of FRESHNESS_ROUTES) {
      const declared = includes?.[route] ?? [];
      for (const path of declared) {
        expect(needed.has(path), `${route} traces unread ${path}`).toBe(true);
      }
      for (const artifact of unreadArtifacts) {
        expect(declared.includes(`./${artifact}`), `${route} traces unread ${artifact}`).toBe(false);
      }
    }
  });
});
