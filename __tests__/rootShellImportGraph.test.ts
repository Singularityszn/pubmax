// What the root shell may pull into the bundle every page downloads.
//
// The components app/layout.tsx mounts ride every route, so whatever they reach
// through STATIC imports is parsed before any page is useful. Measured on a
// production build at 390px on 17 October 2026, every route shipped about
// 900 KB of decoded script before its own code, and about 420 KB of it was app
// code most pages never draw: the analytics consent prompt read one boolean out
// of lib/mapFirstVisitArrival.ts and dragged in the venue index, the shard
// loader, route legs, culture crawls and community prices with it; the
// analytics allowlist read the night-area slugs out of lib/nightAreas.ts and
// took every area's prose and the city pack JSON; and AuthProvider mounted the
// handle claim and the founders' welcome for strangers who can never see them.
//
// The walk follows `import`/`export ... from` and skips `import type` and
// `import()`, which is exactly the line between the eager bundle and a lazy
// chunk. A module named here may still be used by the shell, through a dynamic
// import, once the thing it draws is on screen.

import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

import { describe, expect, it } from "vitest";

const REPO_ROOT = join(__dirname, "..");
const EXTENSIONS = ["", ".ts", ".tsx", ".mjs", ".js", "/index.ts", "/index.tsx"];

function resolveImport(from: string, specifier: string): string | null {
  let base: string;
  if (specifier.startsWith("@/")) base = join(REPO_ROOT, specifier.slice(2));
  else if (specifier.startsWith(".")) base = resolve(dirname(from), specifier);
  else return null;
  for (const extension of EXTENSIONS) {
    const candidate = base + extension;
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return null;
}

const STATIC_IMPORT = /(?:^|\n)\s*(?:import|export)\s+(type\s+)?(?:[^'";]*?\s+from\s+)?["']([^"']+)["']/g;

function staticImports(file: string): string[] {
  const source = readFileSync(file, "utf8");
  const found: string[] = [];
  for (const match of source.matchAll(STATIC_IMPORT)) {
    if (match[1]) continue;
    const resolved = resolveImport(file, match[2] ?? "");
    if (resolved) found.push(resolved);
  }
  return found;
}

/** Every module `entry` reaches eagerly, with the edge that reached it. */
function staticGraph(...entries: string[]): Map<string, string | null> {
  const starts = entries.map((entry) => join(REPO_ROOT, entry));
  const reachedFrom = new Map<string, string | null>(starts.map((start) => [start, null]));
  const queue = [...starts];
  while (queue.length > 0) {
    const file = queue.shift()!;
    if (!/\.(?:ts|tsx|mjs|js)$/.test(file)) continue;
    for (const next of staticImports(file)) {
      if (reachedFrom.has(next)) continue;
      reachedFrom.set(next, file);
      queue.push(next);
    }
  }
  return reachedFrom;
}

function chainTo(graph: Map<string, string | null>, target: string): string {
  const chain: string[] = [];
  for (let at: string | null | undefined = target; at; at = graph.get(at)) {
    chain.unshift(relative(REPO_ROOT, at));
  }
  return chain.join(" -> ");
}

const KEPT_OUT_OF_THE_SHELL = [
  // The map's own library: the venue index, its shards and what they rank with.
  "lib/pubMap.ts",
  "lib/venues.ts",
  "lib/curation.ts",
  "lib/slimShards.ts",
  "lib/londonVenueShards.ts",
  "lib/nearMeAnswer.ts",
  "lib/routeLegs.ts",
  "lib/communityPrice.ts",
  "lib/mapFirstVisitArrival.ts",
  // Planner vocabulary and the crawls built on it.
  "lib/planOccasion.ts",
  "lib/cultureCrawl.ts",
  // Night areas with their prose and the derived city pack.
  "lib/nightAreas.ts",
  // Account overlays only a signed-in reader can see.
  "components/auth/ArrivalWelcome.tsx",
  "components/identity/AccountOnboarding.tsx",
  "lib/foundingMembers.ts",
  // A loading state for one surface's card, with its own stylesheet; only the
  // surfaces that wait behind it load it (components/ui/sample-skeleton.tsx).
  "components/ui/sample-skeleton.tsx",
];

// The auth engine is a lazy chunk, but every route loads it soon after the
// first paint, so what it reaches counts as part of the shell here.
describe("the root shell's eager import graph", () => {
  const graph = staticGraph("app/layout.tsx", "components/auth/AuthEngine.tsx");

  it("walks a real graph rather than an empty one", () => {
    // The shell's own pieces must be found, or a broken walk would pass.
    for (const file of ["components/auth/AuthProvider.tsx", "components/nav/MobileTabBar.tsx", "lib/promptBudget.ts"]) {
      expect(graph.has(join(REPO_ROOT, file)), file).toBe(true);
    }
  });

  it.each(KEPT_OUT_OF_THE_SHELL)("does not reach %s", (file) => {
    const target = join(REPO_ROOT, file);
    expect(existsSync(target), `${file} no longer exists; drop it from the list`).toBe(true);
    expect(graph.has(target), chainTo(graph, target)).toBe(false);
  });

  it("still reads the consent gate and the slug vocabulary through their leaves", () => {
    expect(graph.has(join(REPO_ROOT, "lib/mapFirstVisitArrivalGate.ts"))).toBe(true);
    expect(graph.has(join(REPO_ROOT, "lib/nightAreaSlugs.ts"))).toBe(true);
  });
});

// A cold /map phone spends its first seconds on the link; the auth engine and
// the Supabase client wait for the first pins or the reader's first gesture.
describe("the first-pin shell", () => {
  const graph = staticGraph("app/layout.tsx");

  it.each(["components/auth/AuthEngine.tsx", "lib/authClient.ts"])("does not reach %s", (file) => {
    const target = join(REPO_ROOT, file);
    expect(existsSync(target), `${file} no longer exists; drop it from the list`).toBe(true);
    expect(graph.has(target), chainTo(graph, target)).toBe(false);
  });
});

// DeferredShellExtras mounts the plan outbox flusher on every route as soon as
// it hydrates, so its lazy chunk is downloaded by every page too. It needs the
// active-plan store and the Night Crawl outcome rules, never the planner: one
// `isPlanId` read through lib/plan.ts took night planning and every area's
// prose into that chunk.
describe("the always-mounted plan outbox chunk", () => {
  const graph = staticGraph("components/plan/PlanMutationOutboxHost.tsx");

  it("still reaches the outbox it flushes", () => {
    expect(graph.has(join(REPO_ROOT, "lib/planMutationOutbox.ts"))).toBe(true);
  });

  it.each(["lib/plan.ts", "lib/nightPlanning.ts", "lib/nightAreas.ts"])("does not reach %s", (file) => {
    const target = join(REPO_ROOT, file);
    expect(graph.has(target), chainTo(graph, target)).toBe(false);
  });
});

// The held frames a cold /map, /feed and /social paint first, and the map's own
// loading frame. Every reader sees the pint loader there, so whatever it reaches
// through STATIC imports rides those routes' first load. The wild pour
// (components/wild/PourLoader.tsx and its stylesheet) is for readers who turned
// the wild switch on, and reaches them only as the lazy chunk
// components/wild/PourLoaderSlot.tsx asks for.
describe("the loading frames' eager import graph", () => {
  const FRAMES = [
    "app/map/loading.tsx",
    "app/feed/loading.tsx",
    "app/social/loading.tsx",
    "components/map/MapLoadingFrame.tsx",
  ];
  const WILD_POUR = ["components/wild/PourLoader.tsx", "components/wild/pourLoader.css"];

  it.each(FRAMES)("%s still reaches the pint loader and its classic stylesheet", (frame) => {
    const graph = staticGraph(frame);
    expect(graph.has(join(REPO_ROOT, "components/ui/pint-loader.tsx"))).toBe(true);
    expect(graph.has(join(REPO_ROOT, "components/ui/pintLoader.css"))).toBe(true);
  });

  it.each(FRAMES.flatMap((frame) => WILD_POUR.map((file) => [frame, file] as const)))(
    "%s does not reach %s",
    (frame, file) => {
      const target = join(REPO_ROOT, file);
      expect(existsSync(target), `${file} no longer exists; drop it from the list`).toBe(true);
      const graph = staticGraph(frame);
      expect(graph.has(target), chainTo(graph, target)).toBe(false);
    },
  );
});
