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
const BUILD_PUBMAXXING_SCRIPT = path.join(ROOT, "scripts", "build_pubmaxxing_seed.mjs");

const tempDirs: string[] = [];

function writePubmaxxingFixture(root: string) {
  const sourceDir = path.join(root, "data", "pubmaxxing");
  mkdirSync(path.join(sourceDir, "area-expansion"), { recursive: true });
  mkdirSync(path.join(root, "scripts"), { recursive: true });
  cpSync(BUILD_PUBMAXXING_SCRIPT, path.join(root, "scripts", "build_pubmaxxing_seed.mjs"));
  writeFileSync(
    path.join(sourceDir, "source.json"),
    JSON.stringify({
      sourceRepo: "https://github.com/karanmrn/pubmaxxing",
      sourceCommit: "6eafc34",
      importedAt: "2026-07-07",
      notes: "fixture",
    }),
  );
  writeFileSync(
    path.join(sourceDir, "london_pubs_expanded.csv"),
    [
      "rank,pub_id,pub_name,chain_name,area,full_address,rating,review_count,price_tier,venue_tags,venue_url,menu_url,discovery_source_name,discovery_source_url,discovered_at,notes",
      "1,pub-1,Fixture Arms,Fixture,Soho,1 Test St,4.1,12,££,Pub,not a url,https://fixture.example/menu,Directory,Directory page 7,2026-07-07T00:00:00.000Z,Fixture row",
    ].join("\n"),
  );
  writeFileSync(
    path.join(sourceDir, "london_pub_all_beverages_expanded.csv"),
    [
      "beverage_type,run_id,price_id,pub_id,pub_name,rank,chain_name,area,website,source_url,source_type,menu_page_title,beverage_category,beverage_subcategory,beverage_name,serving_size,unit_volume_ml,abv,is_alcoholic,base_price_gbp,price_options_gbp,bottle_price_gbp,happy_hour_price_gbp,discount_type,discount_desc,discount_days,discount_time_range,currency,price_observed_date,source_observed_at,parse_confidence,raw_context,parser_version",
      "unknown,run-1,price-1,pub-1,Fixture Arms,1,Fixture,Soho,fixture.example,not a url,menu,Fixture Menu,Beer,Lager,Fixture Lager,pint,568,,maybe,5.20,,,,,,,GBP,2026-07-07,2026-07-07T00:00:00.000Z,0.8,raw,v1",
    ].join("\n"),
  );
  writeFileSync(
    path.join(sourceDir, "london_pub_history_seed.csv"),
    [
      "pub_id,pub_name,area,history_query,source_title,source_url,source_description,source_position,observed_at,kg_subject,kg_predicate,kg_object,confidence,notes",
      "pub-1,Fixture Arms,Soho,query,Fixture History,https://fixture.example/history,desc,1,2026-07-07T00:00:00.000Z,pub:pub-1,has_history_source,https://fixture.example/history,medium,valid",
      "pub-2,Broken Arms,Soho,query,Broken History,https://fixture.example/broken,desc,2,2026-07-07T00:00:00.000Z,pub:pub-2,has_history_source,not a url,medium,skip",
    ].join("\n"),
  );
  writeFileSync(
    path.join(sourceDir, "london_pub_discount_mentions.csv"),
    [
      "run_id,pub_id,pub_name,rank,source_url,discount_type,discount_desc,discount_days,discount_time_range,source_observed_at,raw_context",
      "run-1,pub-1,Fixture Arms,1,not a url,offer,fixture offer,Monday,17:00-19:00,2026-07-07T00:00:00.000Z,raw",
    ].join("\n"),
  );
  writeFileSync(
    path.join(sourceDir, "area-expansion", "london_pub_discount_mentions.csv"),
    [
      "run_id,pub_id,pub_name,rank,source_url,discount_type,discount_desc,discount_days,discount_time_range,source_observed_at,raw_context",
      "run-2,pub-1,Fixture Arms,2,https://fixture.example/offers,offer,fixture offer,Tuesday,17:00-19:00,2026-07-07T00:00:00.000Z,raw",
    ].join("\n"),
  );
}

function runPubmaxxingSeedBuild(root: string) {
  const result = spawnSync("node", ["build_pubmaxxing_seed.mjs"], {
    cwd: path.join(root, "scripts"),
    encoding: "utf8",
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`build_pubmaxxing_seed.mjs failed:\n${result.stdout}\n${result.stderr}`);
  }
  const snapshot = JSON.parse(
    readFileSync(path.join(root, "public", "data", "pubmaxxing_seed_snapshot.json"), "utf8"),
  );
  return { stderr: result.stderr, snapshot };
}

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
      "build:pubmaxxing-seed",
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
    const steps = ["build:places-enrichment", "build:slim", "build:city-slim", "build:map-search", "build:pubmaxxing-seed", "build:uk-base"];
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

  it("omits malformed optional URLs and skips rows with malformed critical URLs", () => {
    const root = mkdtempSync(path.join(tmpdir(), "pubmaxxing-seed-test-"));
    tempDirs.push(root);
    writePubmaxxingFixture(root);

    const { stderr, snapshot } = runPubmaxxingSeedBuild(root);

    expect(stderr).toContain("pub venue_url row 2");
    expect(stderr).toContain("beverage source_url row 2");
    expect(stderr).toContain("history kg_object row 3");
    expect(stderr).toContain("discount source_url row 2");
    expect(snapshot.pubs).toHaveLength(1);
    expect(snapshot.pubs[0].venueUrl).toBeUndefined();
    expect(snapshot.pubs[0].discoverySourceUrl).toBeUndefined();
    expect(snapshot.pubs[0].discoverySourceRef).toBe("Directory page 7");
    expect(snapshot.beverages).toHaveLength(1);
    expect(snapshot.beverages[0].sourceUrl).toBeUndefined();
    expect(snapshot.historySeeds).toHaveLength(1);
    expect(snapshot.discountMentions).toHaveLength(1);
    expect(snapshot.summary.unknownAlcoholicRows).toBe(1);
  });

  it("names the pubmaxxing source import timestamp explicitly", () => {
    const root = mkdtempSync(path.join(tmpdir(), "pubmaxxing-seed-test-"));
    tempDirs.push(root);
    writePubmaxxingFixture(root);

    const { snapshot } = runPubmaxxingSeedBuild(root);

    expect(snapshot.sourceImportedAt).toBe("2026-07-07");
    expect(snapshot.generatedAt).toBeUndefined();
  });
});
