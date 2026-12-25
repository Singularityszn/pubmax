import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

const packageJson = JSON.parse(
  readFileSync(path.join(__dirname, "..", "package.json"), "utf8"),
) as { scripts?: Record<string, string> };

const ROOT = path.join(__dirname, "..");

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("build scripts", () => {
  it("keeps gazetteer venues but removes prices without their own evidence", () => {
    const root = mkdtempSync(path.join(tmpdir(), "fake-gazetteer-"));
    tempDirs.push(root);
    mkdirSync(path.join(root, "scripts"), { recursive: true });
    mkdirSync(path.join(root, "data"), { recursive: true });
    mkdirSync(path.join(root, "public/data"), { recursive: true });
    cpSync(path.join(ROOT, "scripts/merge_outer_london_gazetteer.mjs"), path.join(root, "scripts/merge_outer_london_gazetteer.mjs"));
    writeFileSync(path.join(root, "data/outer_london_gazetteer_seed.json"), JSON.stringify({ pubs: [] }));
    writeFileSync(path.join(root, "public/data/pint_prices_app_dataset.json"), JSON.stringify([
      { pub_name: "Fake pub", latitude: 51.5, longitude: 0, source_datasets: "outer_london_gazetteer_seed", price_gbp: 5, price_text: "£5.00", pub_url: "", scraped_at_values: "" },
      { pub_name: "Other pub", latitude: 51.5, longitude: 0.1, source_datasets: "outer_london_gazetteer_seed", price_gbp: 6, price_text: "£6.00", pub_url: "https://example.org/menu", scraped_at_values: "2026-10-01" },
    ]));
    const run = spawnSync(process.execPath, [path.join(root, "scripts/merge_outer_london_gazetteer.mjs"), "--existing-only"], { encoding: "utf8" });
    expect(run.status).toBe(0);
    const rows = JSON.parse(readFileSync(path.join(root, "public/data/pint_prices_app_dataset.json"), "utf8"));
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ price_gbp: null, price_text: "" });
    expect(rows[1]).toMatchObject({ price_gbp: 6 });
  });

  it("regenerates bundled data artifacts before the production build", () => {
    const root = mkdtempSync(path.join(tmpdir(), "pubmax-build-order-test-"));
    tempDirs.push(root);
    const steps = [
      "prepare:maplibre-worker",
      "build:uk-price-index",
      "build:places-enrichment",
      "build:slim",
      "build:nonbeer-listed-index",
      "build:city-slim",
      "build:map-search",
      "build:beer-prices",
      "build:reviewed-listings",
      "build:uk-base",
      "build:discover-board",
      "build:uk-town-pints",
      "build:map-opening",
    ];
    const bin = path.join(root, "node_modules", ".bin");
    mkdirSync(bin, { recursive: true });
    writeFileSync(
      path.join(bin, "next"),
      '#!/bin/sh\nprintf "next %s\\n" "$*" >> build-order.log\n',
      { mode: 0o755 },
    );
    writeFileSync(path.join(root, "package.json"), JSON.stringify({
      scripts: {
        build: packageJson.scripts?.build,
        "build:data": packageJson.scripts?.["build:data"],
        ...Object.fromEntries(steps.map((step) => [
          step, `printf '%s\\n' '${step}' >> build-order.log`,
        ])),
      },
    }));
    cpSync(path.join(ROOT, ".npmrc"), path.join(root, ".npmrc"));
    cpSync(path.join(ROOT, "scripts/next-build.sh"), path.join(root, "scripts/next-build.sh"));

    cpSync(path.join(ROOT, "scripts/build-data.mjs"), path.join(root, "scripts/build-data.mjs"));

    // CI skips the machine-wide build lock, which another worktree may hold.
    const result = spawnSync("npm", ["run", "build"], { cwd: root, encoding: "utf8", env: { ...process.env, CI: "1" } });
    if (result.error) throw result.error;
    expect(result.status, result.stderr).toBe(0);
    const order = readFileSync(path.join(root, "build-order.log"), "utf8").trimEnd().split("\n");
    expect(order.slice(steps.length)).toEqual(["build:uk-price-index", "--check", "next build"]);
    const data = order.slice(0, steps.length);
    expect([...data].sort()).toEqual([...steps].sort());
    expect(data[0]).toBe("prepare:maplibre-worker");
    const chain = ["build:slim", "build:uk-base", "build:discover-board"];
    expect(data.filter((step) => chain.includes(step))).toEqual(chain);

    // A failed step stops the build before next build.
    rmSync(path.join(root, "build-order.log"));
    const scripts = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")).scripts;
    writeFileSync(path.join(root, "package.json"), JSON.stringify({ scripts: { ...scripts, "build:slim": "exit 3" } }));
    expect(spawnSync("npm", ["run", "build"], { cwd: root, encoding: "utf8" }).status).toBe(1);
    const stopped = readFileSync(path.join(root, "build-order.log"), "utf8");
    expect(stopped).not.toContain("build:uk-base");
    expect(stopped).not.toContain("next build");
  });

  it("builds Discover and Social prices in a CLI Preview before Next supplies the public revision", () => {
    const root = mkdtempSync(path.join(tmpdir(), "pubmax-discover-build-test-"));
    tempDirs.push(root);
    mkdirSync(path.join(root, "public/data"), { recursive: true });
    mkdirSync(path.join(root, "data/generated"), { recursive: true });
    mkdirSync(path.join(root, "scripts"));
    cpSync(
      path.join(ROOT, "scripts/build_discover_board.mjs"),
      path.join(root, "scripts/build_discover_board.mjs"),
    );
    cpSync(path.join(ROOT, ".npmrc"), path.join(root, ".npmrc"));
    writeFileSync(path.join(root, "package.json"), JSON.stringify({
      scripts: {
        "build:discover-board": packageJson.scripts?.["build:discover-board"],
      },
    }));
    for (const input of [
      "lib",
      "node_modules",
      "data/generated/uk_pub_search.json",
      "data/uk_base_joined_ids.json",
      "public/data/cities",
      "public/data/uk_base_venue_id_aliases.json",
      "public/data/venue_id_aliases.json",
      "public/data/drink_price_updates",
      "public/data/food_price_updates",
      "public/data/pint_prices_app_dataset.json",
      "public/data/spoonme",
      "public/data/uk_base",
      "public/data/uk_prices",
      "public/data/venues_slim.json",
      "public/data/wetherspoons",
    ]) {
      symlinkSync(path.join(ROOT, input), path.join(root, input));
    }

    const result = spawnSync("npm", ["run", "build:discover-board"], {
      cwd: root,
      encoding: "utf8",
      env: {
        PATH: process.env.PATH,
        NODE_ENV: "production",
        VERCEL: "1",
        VERCEL_ENV: "preview",
        VERCEL_DEPLOYMENT_ID: "dpl_preview",
        PUBMAX_BUILD_COMMIT_SHA: "949e0592b9ac6b8ee2b6b375fd5c686171791a30",
        TSX_TSCONFIG_PATH: path.join(ROOT, "tsconfig.json"),
      },
    });

    if (result.error) throw result.error;
    expect(result.status, result.stderr).toBe(0);
    const board = JSON.parse(
      readFileSync(path.join(root, "public/data/discover/board.json"), "utf8"),
    );
    expect(board.cheapest.length).toBeGreaterThan(0);
    expect(board.baselines.length).toBeGreaterThan(0);
    const social = JSON.parse(readFileSync(path.join(root, "data/generated/social_feed_prices.json"), "utf8"));
    expect(social.revision).toBe("dpl_preview");
    expect(social.candidates.length).toBeGreaterThan(0);
    expect(social.alternatives.priceRead).toBe("ready");
  });

  it("regenerates every input of the search index before it during validation", () => {
    const root = mkdtempSync(path.join(tmpdir(), "pubmax-validation-order-"));
    tempDirs.push(root);
    mkdirSync(path.join(root, "scripts"));
    mkdirSync(path.join(root, "lib"));
    cpSync(path.join(ROOT, "scripts/prevalidate-data.mjs"), path.join(root, "scripts/prevalidate-data.mjs"));
    cpSync(path.join(ROOT, "lib/dataRevision.mjs"), path.join(root, "lib/dataRevision.mjs"));
    writeFileSync(path.join(root, "scripts/validate-data.mjs"), 'import { appendFileSync } from "node:fs"; appendFileSync("order.log", "validate\\n");');
    const steps = ["build:places-enrichment", "build:slim", "build:city-slim", "build:map-search", "build:uk-base"];
    writeFileSync(path.join(root, "package.json"), JSON.stringify({ scripts: {
      "validate-data": packageJson.scripts?.["validate-data"],
      ...Object.fromEntries(steps.map((step) => [step, `node -e "require('fs').appendFileSync('order.log', '${step}\\n')"`])),
    } }));
    const env = { ...process.env };
    delete env.PUBMAX_VERIFY_COMMITTED_DATA;
    const result = spawnSync("npm", ["run", "validate-data"], { cwd: root, encoding: "utf8", env });
    if (result.error) throw result.error;
    expect(result.status, result.stderr).toBe(0);
    const order = readFileSync(path.join(root, "order.log"), "utf8").trimEnd().split("\n");
    expect(order).toEqual([...steps, "validate"]);
  });

  it("skips bundled-data regeneration when validating committed artifacts", () => {
    const result = spawnSync(
      "node",
      [path.join(ROOT, "scripts", "prevalidate-data.mjs")],
      {
        cwd: ROOT,
        encoding: "utf8",
        env: { ...process.env, PUBMAX_VERIFY_COMMITTED_DATA: "1" },
      },
    );
    if (result.error) throw result.error;
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("SKIP prevalidate-data");
  });

  it("regenerates the UK overview and place search index with the UK base layer", () => {
    expect(packageJson.scripts?.["build:uk-base"]).toBe(
      "node scripts/build_uk_base_shards.mjs && node scripts/build_uk_place_index.mjs && node scripts/build_uk_base_overview.mjs && node scripts/build_uk_pub_search_index.mjs",
    );
  });
});
