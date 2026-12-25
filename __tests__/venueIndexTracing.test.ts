// EVERY REQUEST-TIME DATA-PACK READER MUST SHIP THE FILES IT OPENS.
//
// lib/venueIndex.ts builds each city pack path from config at request time, and
// lib/venueDetailArtifact.server.ts builds the detail manifest, rows and raw dataset paths
// the same way, so Next cannot discover those files from the reader bundle. A
// build may still contain them through incidental route grouping, but that is
// not a contract.
//
// Route discovery therefore follows local imports from App Router entries to
// each pack's modules (lib/venueIndexTracing.mjs RUNTIME_DATA_PACKS). This test
// pins three things independently: a synthetic import graph proves discovery
// follows helpers, converts route conventions and merges two packs on one
// route; every reader in the real graph must be represented in evaluated Next
// config; and no module may assemble a data path at request time on a route's
// import graph without being declared or carried as a named exception.

import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterEach, beforeAll, describe, expect, it } from "vitest";

import {
  RUNTIME_DATA_PACKS,
  RUNTIME_PATH_MODULES_PENDING_DECLARATION,
  RUNTIME_PATH_MODULES_TRACED_ELSEWHERE,
  discoverRuntimePathModules,
  createRuntimeRouteLookup,
} from "@/lib/venueIndexTracing.mjs";
import { CITY_VENUE_PACKS } from "@/lib/cityVenuePacks.mjs";
import { MAP_EAGER_VENUE_INDEX_TRACING_INCLUDE } from "@/lib/mapEagerVenueIndexFile.mjs";
import { VENUE_IMAGE_HOST_TRACING_INCLUDES } from "@/lib/venueImageHostFiles.mjs";
import { rowsFromSlimPayload } from "@/lib/slimPayload";
import { defined } from "@/__tests__/helpers/defined";

const root = join(__dirname, "..");
const temporaryRoots: string[] = [];

function tracingIncludes(): Record<string, string[]> {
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

function writeFixture(relativePath: string, source: string): void {
  const fixtureRoot = temporaryRoots.at(-1);
  if (!fixtureRoot) throw new Error("fixture root missing");
  const file = join(fixtureRoot, relativePath);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, source);
}

afterEach(() => {
  for (const directory of temporaryRoots.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("runtime data-pack tracing", () => {
  let includes: ReturnType<typeof tracingIncludes>;
  let routesFor: ReturnType<typeof createRuntimeRouteLookup>;

  beforeAll(() => {
    includes = tracingIncludes();
    routesFor = createRuntimeRouteLookup(root);
  });

  it("declares every pack file for every discovered runtime reader of that pack", () => {
    expect(RUNTIME_DATA_PACKS.length).toBeGreaterThan(0);
    for (const pack of RUNTIME_DATA_PACKS) {
      expect(pack.modules.length, `${pack.id} must name its modules`).toBeGreaterThan(0);
      expect(pack.files.length, `${pack.id} must declare files`).toBeGreaterThan(0);
      for (const packModule of pack.modules) {
        const routes = routesFor(packModule);

        expect(routes.length, `${packModule} must have runtime readers`).toBeGreaterThan(0);
        for (const route of routes) {
          expect(includes[route], `${route} must declare ${pack.id} files`).toBeDefined();
          for (const file of pack.files) {
            expect(includes[route], `${route} is missing ${file}`).toContain(file);
          }
        }
      }
    }
  });

  it("ships the map's eager shard to the pages that link a pub into the map", () => {
    const routes = routesFor("lib/mapEagerVenueIndex.server.ts");
    expect(routes).toEqual(
      expect.arrayContaining([
        "/drink/\\[slug\\]",
        "/area/\\[slug\\]/drink/\\[brand\\]",
      ]),
    );

    for (const route of routes) {
      expect(includes[route]).toContain(MAP_EAGER_VENUE_INDEX_TRACING_INCLUDE);
    }
  });

  it("traces the image-proxy allowlist datasets without widening other routes", () => {
    expect(includes["/api/image-proxy"]).toEqual(VENUE_IMAGE_HOST_TRACING_INCLUDES);
  });

  it("ships non-London slim packs to every venue-detail reader", () => {
    const oxfordPack = "./public/data/cities/oxford/venues_slim.json";
    const oxfordVenues = (rowsFromSlimPayload(
      JSON.parse(readFileSync(join(root, oxfordPack.slice(2)), "utf8")),
    ) ?? []) as Array<{ id: string }>;
    expect(oxfordVenues.some((venue) => venue.id === "venue-oxf-16404bl")).toBe(true);

    for (const route of [
      "/api/venue/\\[id\\]",
      "/api/plans/\\[id\\]/getin",
      "/recap/\\[storyId\\]",
    ]) {
      expect(includes[route], `${route} must ship the Oxford pack`).toContain(oxfordPack);
    }
  });

  it("ships every file referenced by active map manifests", () => {
    const manifests = [
      join(root, "public", "data", "uk_base", "manifest.json"),
      ...Object.entries(CITY_VENUE_PACKS)
        .filter(([cityId, pack]) => pack.enabled && cityId !== "london")
        .map(([, pack]) =>
          join(
            root,
            "public",
            pack.slimVenuesPath
              .replace(/^\//, "")
              .replace(/\.json$/, ".manifest.json"),
          ),
        ),
    ];

    for (const manifestPath of manifests) {
      expect(existsSync(manifestPath), `${manifestPath} must be committed`).toBe(true);
      const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
        urlPrefix?: string;
        shards?: Array<{ id?: string; url?: string }>;
      };
      expect(Array.isArray(manifest.shards), `${manifestPath} must list shards`).toBe(true);

      for (const shard of manifest.shards ?? []) {
        const url =
          typeof shard.url === "string"
            ? shard.url
            : `${manifest.urlPrefix ?? ""}${shard.id ?? ""}.json`;
        const assetPath = join(root, "public", url.replace(/^\//, ""));
        expect(existsSync(assetPath), `${manifestPath} references missing ${url}`).toBe(true);
      }
    }
  });

  it("flags a module that opens a path it assembled, and ignores a literal one", () => {
    temporaryRoots.push(mkdtempSync(join(tmpdir(), "venue-index-tracing-")));

    writeFixture(
      "lib/assembled.ts",
      'import { readFile } from "node:fs/promises";\n' +
        'import path from "node:path";\n' +
        'import { FILE } from "@/lib/fileName";\n' +
        "export const read = () => readFile(path.join(process.cwd(), FILE), \"utf8\");\n",
    );
    writeFixture("lib/fileName.ts", 'export const FILE = "public/data/thing.json";\n');
    writeFixture(
      "lib/literal.ts",
      'import { readFile } from "node:fs/promises";\n' +
        'import path from "node:path";\n' +
        'export const read = () =>\n' +
        '  readFile(path.join(process.cwd(), "public", "data", "fixed.json"), "utf8");\n',
    );
    writeFixture(
      "lib/unreachable.ts",
      'import { readFile } from "node:fs/promises";\n' +
        'import path from "node:path";\n' +
        'export const read = (name: string) => readFile(path.join(process.cwd(), name), "utf8");\n',
    );
    writeFixture(
      "lib/resolved.ts",
      'import { readFile } from "node:fs/promises";\n' +
        'import path from "node:path";\n' +
        'import { FILE } from "@/lib/fileName";\n' +
        'export const read = () => readFile(path.resolve(process.cwd(), FILE), "utf8");\n',
    );
    writeFixture(
      "lib/templated.ts",
      'import { readFile } from "node:fs/promises";\n' +
        'import { FILE } from "@/lib/fileName";\n' +
        "export const read = () => readFile(`${process.cwd()}/public/${FILE}`, \"utf8\");\n",
    );
    writeFixture(
      "lib/templatedLiteral.ts",
      'import { readFile } from "node:fs/promises";\n' +
        "export const read = () =>\n" +
        "  readFile(`${process.cwd()}/public/data/fixed.json`, \"utf8\");\n",
    );
    writeFixture(
      "app/reader/page.tsx",
      'import "@/lib/assembled";\nimport "@/lib/literal";\nimport "@/lib/resolved";\n' +
        'import "@/lib/templated";\nimport "@/lib/templatedLiteral";\n' +
        "export default function Page() { return null; }\n",
    );

    expect(discoverRuntimePathModules(defined(temporaryRoots[0]))).toEqual([
      "lib/assembled.ts",
      "lib/resolved.ts",
      "lib/templated.ts",
    ]);
  });

  it("accounts for every runtime-assembled data read a route can reach", () => {
    const modules = discoverRuntimePathModules(root);
    const inPacks = new Set(RUNTIME_DATA_PACKS.flatMap((pack) => pack.modules));

    expect(modules.length).toBeGreaterThan(0);
    for (const found of modules) {
      const accounted =
        inPacks.has(found) ||
        found in RUNTIME_PATH_MODULES_TRACED_ELSEWHERE ||
        found in RUNTIME_PATH_MODULES_PENDING_DECLARATION;
      expect(
        accounted,
        `${found} assembles a data path at request time, so it must be a RUNTIME_DATA_PACK ` +
          "module, named in RUNTIME_PATH_MODULES_TRACED_ELSEWHERE, or carried in " +
          "RUNTIME_PATH_MODULES_PENDING_DECLARATION with what it opens",
      ).toBe(true);
    }

    // The two exception lists may only shrink: nothing in them may be stale, and
    // a module that has since been declared must leave the pending list.
    for (const excepted of [
      ...Object.keys(RUNTIME_PATH_MODULES_TRACED_ELSEWHERE),
      ...Object.keys(RUNTIME_PATH_MODULES_PENDING_DECLARATION),
    ]) {
      expect(modules, `${excepted} no longer assembles a runtime path`).toContain(excepted);
      expect(inPacks.has(excepted), `${excepted} is declared, so drop its exception`).toBe(false);
    }
    for (const reason of Object.values(RUNTIME_PATH_MODULES_PENDING_DECLARATION)) {
      expect(reason.length, "a pending module must say what it opens").toBeGreaterThan(0);
    }
  });
});
