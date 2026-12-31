#!/usr/bin/env node
/*
 * Runs the bundled-data steps that `next build` needs, three at a time.
 *
 * Each step names the steps whose output it reads, or whose input it replaces.
 * A new step that reads generated data must name its producer here: nothing
 * else keeps the order. The largest step holds about 1 GB, which is why the
 * limit is three.
 */
import { spawn } from "node:child_process";

const LIMIT = 3;
const STEPS = {
  "build:uk-price-index": [],
  "build:ie-price-bundle": [],
  "build:places-enrichment": [],
  "build:offer-packs": [],
  "build:coffee-pilot": [],
  "build:slim": [],
  "build:city-slim": [],
  // Reads the committed reviewed keys that uk-base replaces.
  "build:beer-prices": [],
  "build:reviewed-listings": [],
  "build:nonbeer-listed-index": ["build:slim"],
  "build:map-search": ["build:places-enrichment", "build:slim", "build:city-slim"],
  "build:uk-base": ["build:slim", "build:city-slim", "build:beer-prices"],
  "build:discover-board": ["build:uk-price-index", "build:reviewed-listings", "build:map-search", "build:uk-base"],
  "build:guinness-zero": ["build:uk-price-index", "build:places-enrichment", "build:slim", "build:city-slim", "build:uk-base"],
  "build:uk-town-pints": ["build:uk-price-index", "build:ie-price-bundle", "build:places-enrichment", "build:uk-base"],
  "build:near-drinks": ["build:uk-price-index", "build:ie-price-bundle", "build:reviewed-listings", "build:uk-base"],
  "build:spoons-beer-prices": ["build:uk-price-index", "build:uk-base"],
  "build:map-opening": ["build:city-slim", "build:uk-price-index", "build:reviewed-listings", "build:map-search", "build:uk-base"],
};

const started = new Set();
const done = new Set();
const running = new Set();
let failed = false;

function run(step) {
  const from = Date.now();
  const output = [];
  const child = spawn("npm", ["run", step], { stdio: ["ignore", "pipe", "pipe"] });
  started.add(step);
  running.add(child);
  child.stdout.on("data", (chunk) => output.push(chunk));
  child.stderr.on("data", (chunk) => output.push(chunk));
  child.once("error", (error) => output.push(Buffer.from(`${error.message}\n`)));
  child.once("close", (code, signal) => {
    running.delete(child);
    // One block for each step: the lines of two steps never mix.
    process.stdout.write(Buffer.concat(output));
    console.log(`[build-data] ${step} ${code === 0 ? "done" : `failed (${signal ?? code})`} in ${((Date.now() - from) / 1000).toFixed(1)}s`);
    if (code === 0) done.add(step);
    else {
      failed = true;
      process.exitCode = 1;
    }
    next();
  });
}

function next() {
  if (failed) return;
  for (const [step, needs] of Object.entries(STEPS)) {
    if (running.size >= LIMIT) return;
    if (!started.has(step) && needs.every((need) => done.has(need))) run(step);
  }
  // A misspelt or circular need would leave a step out, and stale data would ship.
  if (running.size === 0 && done.size < Object.keys(STEPS).length) {
    const left = Object.keys(STEPS).filter((step) => !done.has(step));
    console.error(`[build-data] these steps can never start: ${left.join(", ")}`);
    process.exitCode = 1;
  }
}

next();
