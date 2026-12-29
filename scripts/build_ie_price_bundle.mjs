#!/usr/bin/env node
// Bundle the cleaned Ireland daily price batches into one server-read file.
// The source rows stay in data/ie_prices/batches/YYYY-MM-DD.jsonl; this file is
// the generated copy the app reads. Every row remains EUR.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { needsIrishPriceReview } from "../lib/priceRowEligibility.mjs";

const ROOT = process.cwd();
const BATCH_DIR = path.join(ROOT, "data/ie_prices/batches");
const OUT_DIR = path.join(ROOT, "public/data/ie_prices");
const OUT_PATH = path.join(OUT_DIR, "rows.json");

const files = readdirSync(BATCH_DIR).filter((name) => /^\d{4}-\d{2}-\d{2}(?:-[a-z0-9-]+)?\.jsonl$/.test(name)).sort();
const rows = files.flatMap((name) =>
  readFileSync(path.join(BATCH_DIR, name), "utf8").split("\n").map((line, index) => {
    if (!line) return null;
    const row = JSON.parse(line);
    if (needsIrishPriceReview(row)) throw new Error(`${name} line ${index + 1} needs review of its serving or offer terms`);
    return row;
  }).filter(Boolean));
mkdirSync(OUT_DIR, { recursive: true });
writeFileSync(OUT_PATH, JSON.stringify({ version: 1, rows }));
console.log(`Ireland price bundle → ${rows.length} rows from ${files.length} batch file(s) in ${path.relative(ROOT, OUT_PATH)}`);
