#!/usr/bin/env node
// Lays the committed price bundle out for one-pub reads, then proves that the file
// answers every venue exactly as the full parse of the bundle does. `--check` only
// refuses an index that was built from another copy of the bundle.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { bundleRowsByVenue, parseUkPriceBundleRows } from "../lib/ukPriceBundle.ts";
import { encodeUkPriceIndex, UkPriceIndex } from "../lib/ukPriceIndex.ts";
import { UK_PRICE_BUNDLE_FILE, UK_PRICE_INDEX_FILE, UK_PRICE_INDEX_MAGIC } from "../lib/ukPriceIndexFile.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const target = path.join(root, UK_PRICE_INDEX_FILE);
const checking = process.argv.includes("--check");
if (checking || process.argv.includes("--rebuild") || process.env.CI || process.env.VERCEL ||
    process.env.NODE_ENV === "production" || process.cwd() !== root) {
  const bundle = readFileSync(path.join(root, UK_PRICE_BUNDLE_FILE));
  const digest = createHash("sha256").update(bundle).digest("hex");
  if (checking) check(digest);
  else build(bundle, digest);
} else {
  const { buildOnce } = await import("./lib/buildOnce.ts");
  buildOnce(
    ["--import", "tsx", "scripts/build_uk_price_index.mjs", "--rebuild"],
    [target, `${target}.tmp`],
    {},
    "inherit",
  );
}

function check(digest) {
  const header = Buffer.from(UK_PRICE_INDEX_MAGIC + digest, "latin1");
  if (!existsSync(target) || !readFileSync(target).subarray(0, header.length).equals(header)) {
    throw new Error(`${UK_PRICE_INDEX_FILE} does not match ${UK_PRICE_BUNDLE_FILE}. Run npm run build:uk-price-index.`);
  }
}

function build(bundle, digest) {
  const raw = JSON.parse(bundle.toString("utf8"));
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(`${target}.tmp`, encodeUkPriceIndex(raw, digest));

  const index = new UkPriceIndex(readFileSync(`${target}.tmp`));
  const expected = bundleRowsByVenue(parseUkPriceBundleRows(raw));
  assert.deepEqual([...index.keys()], [...expected.keys()], "the index lists different venues");
  let rows = 0;
  for (const [id, held] of expected) {
    assert.equal(JSON.stringify(index.get(id)), JSON.stringify(held), `the index answers ${id} differently`);
    rows += held.length;
  }
  renameSync(`${target}.tmp`, target);
  console.log(`uk price index: ${rows} row(s) over ${index.size} venue(s) match the bundle`);
}
