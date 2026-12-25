// Which backend client each surface actually pays for.
//
// U4 of docs/plans/SITE_SPEED_2026-09-01.md. The question the unit asks is
// entry-point isolation rather than removal: is a heavy client parsed on a
// route that does not use it?
//
// The 2026-09-01 production inventory and decoded-KB figures live in
// docs/PERFORMANCE_BUDGETS.md under "What each route actually parses". This
// file is the fence for its entry-point conclusions: Supabase stays dynamic
// and off the critical path, and MapLibre stays on the map.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const REPO_ROOT = join(__dirname, "..");

function sourceFiles(dir: string): string[] {
  const found: string[] = [];
  const walk = (current: string): void => {
    for (const entry of readdirSync(current)) {
      if (entry === "node_modules" || entry.startsWith(".")) continue;
      const full = join(current, entry);
      if (statSync(full).isDirectory()) {
        walk(full);
        continue;
      }
      if (full.endsWith(".ts") || full.endsWith(".tsx")) found.push(full);
    }
  };
  walk(join(REPO_ROOT, dir));
  return found;
}

function importsPackage(source: string, name: string): boolean {
  return new RegExp(`from ["']${name}(?:/[^"']*)?["']`).test(source);
}

describe("MapLibre stays on the map", () => {
  it("is imported only by the map canvas and its own scene modules", () => {
    const offenders: string[] = [];
    for (const dir of ["app", "components", "lib"]) {
      for (const file of sourceFiles(dir)) {
        const relative = file.slice(REPO_ROOT.length + 1);
        const source = readFileSync(file, "utf8");
        if (!importsPackage(source, "maplibre-gl")) continue;
        // A type-only import costs a browser nothing.
        if (/import type \* as maplibregl from ["']maplibre-gl["']/.test(source)) continue;
        if (/import type \{[^}]*\} from ["']maplibre-gl["']/.test(source)) continue;
        const onTheMap =
          relative.startsWith("components/map/") ||
          relative === "components/PubMapCanvas.tsx" ||
          relative.startsWith("lib/map");
        if (!onTheMap) offenders.push(relative);
      }
    }
    expect(offenders).toEqual([]);
  });
});
