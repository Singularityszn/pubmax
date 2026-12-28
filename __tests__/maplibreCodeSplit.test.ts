import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { MAPLIBRE_WORKER_URL } from "@/lib/maplibreWorkerAssets";

// Perf lane: MapLibre must not ride the PubMap shell's first-load chunk.
// These are source locks so a silent re-static-import fails CI.

const pubMap = readFileSync(join(process.cwd(), "components/map/pubmap/LiveMapFrame.tsx"), "utf8");
const canvas = readFileSync(join(process.cwd(), "components/PubMapCanvas.tsx"), "utf8");
const globalsCss = readFileSync(join(process.cwd(), "app/globals.css"), "utf8");
const packageJson = JSON.parse(readFileSync(join(process.cwd(), "package.json"), "utf8"));

describe("maplibre cold-open code split", () => {
  it("loads PubMapCanvas via next/dynamic (ssr:false), not a static value import", () => {
    // The loader is behind a factory because React caches a REJECTED lazy for
    // ever: a retry after a blocked chunk has to build a fresh one or it
    // replays the rejection without touching the network
    // (lib/mapCanvasAvailability.ts). The import stays dynamic either way,
    // which is the whole of what keeps MapLibre out of this shell chunk.
    expect(pubMap).toMatch(/function loadPubMapCanvas\(\) \{\s*return dynamic\(loadMapCanvas,/);
    const loader = readFileSync(join(process.cwd(), "components/map/loadMapCanvas.ts"), "utf8");
    expect(loader).toMatch(/import\(["']@\/components\/map\/mapCanvasEntry["']\)/);
    expect(loader).not.toMatch(/^import [^\n]*mapCanvasEntry/m);
    expect(pubMap).toMatch(/pubMapCanvasForAttempt/);
    expect(pubMap).toMatch(/ssr:\s*false/);
    // No static default import of the canvas module.
    expect(pubMap).not.toMatch(/^import PubMapCanvas from/m);
    expect(pubMap).not.toMatch(/import PubMapCanvas,/);
  });

  it("keeps a full-bleed map-shaped skeleton so CLS stays 0 during the split", () => {
    expect(pubMap).toMatch(/mapCanvasSkeleton/);
    expect(globalsCss).toMatch(/\.mapCanvasSkeleton\s*\{/);
    expect(globalsCss).toMatch(/background:\s*var\(--ink-deep/);
  });

  it("defers tfl_lines transit GeoJSON past the first assembleScene", () => {
    // First scene assembly must not pass the live transit path (MapLibre would
    // fetch /data/tfl_lines.json on the critical path).
    expect(canvas).toMatch(/transitLinesPath:\s*null/);
    expect(canvas).toMatch(/buildTransitLines/);
    expect(canvas).toMatch(/map\.once\(\s*["']idle["']/);
    // Fallback when continuous tile paint starves `idle`.
    expect(canvas).toMatch(/setTimeout\(loadDeferredTransit,\s*2500\)/);
  });

  it("keeps value maplibre-gl imports only inside the canvas chunk modules", () => {
    // PubMap shell must not import maplibre-gl by value.
    expect(pubMap).not.toMatch(/from ["']maplibre-gl["']/);
    // Canvas + its helpers remain the only value importers (locked locations).
    const donut = readFileSync(
      join(process.cwd(), "components/map/canvas/donutClusters.ts"),
      "utf8",
    );
    const camera = readFileSync(
      join(process.cwd(), "components/map/canvas/useMapCamera.ts"),
      "utf8",
    );
    expect(canvas).toMatch(/import \* as maplibregl from ["']maplibre-gl["']/);
    expect(donut).toMatch(/from ["']maplibre-gl["']/);
    expect(camera).toMatch(/from ["']maplibre-gl["']/);
  });

  it("configures the MapLibre 6 module worker for webpack", () => {
    // ignore-scripts skips predev/prebuild, so both steps live in the commands
    // npm actually runs. The fresh check stays ahead of next dev.
    expect(packageJson.scripts.dev).toBe(
      "node scripts/check_node_modules_fresh.mjs && npm run prepare:maplibre-worker && npm run build:places-enrichment && npm run build:offer-packs && npm run build:coffee-pilot && next dev --webpack",
    );
    expect(packageJson.scripts.build).toMatch(/^npm run build:inputs && /);
    expect(packageJson.scripts["build:inputs"]).toMatch(/^npm run prepare:maplibre-worker && /);
  });

  it("copies the engine and both worker modules unchanged to the installed-version public URL", () => {
    const root = process.cwd();
    const fixture = mkdtempSync(join(root, ".maplibre-worker-test-"));
    const installedPackage = join(root, "node_modules/maplibre-gl");
    const { version } = JSON.parse(readFileSync(join(installedPackage, "package.json"), "utf8"));
    const modules = ["maplibre-gl.css", "maplibre-gl.mjs", "maplibre-gl-worker.mjs", "maplibre-gl-shared.mjs"];

    try {
      for (const directory of ["scripts/lib", "lib", "node_modules/maplibre-gl/dist"]) {
        mkdirSync(join(fixture, directory), { recursive: true });
      }
      for (const file of ["scripts/copy_maplibre_worker.mjs", "scripts/lib/maplibreWorkerModules.mjs", "lib/maplibreVendor.mjs"]) {
        copyFileSync(join(root, file), join(fixture, file));
      }
      copyFileSync(join(installedPackage, "package.json"), join(fixture, "node_modules/maplibre-gl/package.json"));
      for (const file of modules) {
        copyFileSync(join(installedPackage, "dist", file), join(fixture, "node_modules/maplibre-gl/dist", file));
      }

      execFileSync(process.execPath, [join(fixture, "scripts/copy_maplibre_worker.mjs")], { cwd: fixture });

      const vendorDirectory = join(fixture, "public/vendor/maplibre");
      expect(readdirSync(vendorDirectory)).toEqual([version]);
      expect(readdirSync(join(vendorDirectory, version)).sort()).toEqual([...modules].sort());
      for (const file of modules) {
        expect(readFileSync(join(vendorDirectory, version, file))).toEqual(readFileSync(join(installedPackage, "dist", file)));
      }
      expect(readFileSync(join(fixture, "public", MAPLIBRE_WORKER_URL))).toEqual(
        readFileSync(join(installedPackage, "dist/maplibre-gl-worker.mjs")),
      );
    } finally {
      rmSync(fixture, { recursive: true, force: true });
    }
  });

  it("writes the worker modules when next dev loads its config", () => {
    // A bare `next dev` skips the npm step, and without the worker no map draws.
    // The config runs from a fixture with its own public/, so the real
    // public/vendor of a server in this checkout is never touched.
    const root = process.cwd();
    const installedWorker = readFileSync(join(root, "node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs"));
    const fixture = mkdtempSync(join(root, ".maplibre-worker-test-"));

    try {
      copyFileSync(join(root, "next.config.mjs"), join(fixture, "next.config.mjs"));
      for (const entry of [".git", "data", "lib", "node_modules", "package.json", "scripts"]) {
        symlinkSync(join(root, entry), join(fixture, entry));
      }
      mkdirSync(join(fixture, "public"));
      for (const entry of readdirSync(join(root, "public"))) {
        if (entry !== "vendor") symlinkSync(join(root, "public", entry), join(fixture, "public", entry));
      }

      execFileSync(process.execPath, ["--input-type=module", "-e", "await import('./next.config.mjs')"], {
        cwd: fixture,
        env: { ...process.env, NODE_ENV: "development" },
      });

      expect(readFileSync(join(fixture, "public", MAPLIBRE_WORKER_URL))).toEqual(installedWorker);
    } finally {
      rmSync(fixture, { recursive: true, force: true });
    }
  });

  it("uses the MapLibre 6 missing-image resolver", () => {
    expect(canvas).toMatch(/map\.setMissingStyleImageResolver\(/);
    expect(canvas).not.toMatch(/map\.on\(["']styleimagemissing["']/);
  });
});
