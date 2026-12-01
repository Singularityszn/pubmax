#!/usr/bin/env node

// Build: NEXT_DIST_DIR=.next-prod PUBMAX_E2E_KEYLESS=1 npm run build
// Restore build data: git restore public/data
// Serve: NEXT_DIST_DIR=.next-prod PUBMAX_E2E_KEYLESS=1 npm run start -- --port 3200
// Measure five runs: npm run perf:pubmax-speed
// Smoke one run: npm run perf:pubmax-speed:smoke
// Check live: PUBMAX_SPEED_BASE_URL=https://pubmaxxing.com PUBMAX_SPEED_ENGINE=webkit npm run perf:pubmax-speed
// The full run stores five samples for six journeys. Smoke stores one.
// WebKit is unthrottled. Chromium uses CDP 150ms / 1.6Mbps / 4x CPU throttling.

import { appendFile, mkdir, readFile, stat } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import path from "node:path";
import process from "node:process";
import { chromium, webkit } from "@playwright/test";

const ROOT = process.cwd();
const RESULTS = path.join(ROOT, "data/pubmax-speed/results.md");
const RUNS = Number(process.env.PUBMAX_SPEED_RUNS ?? 5);
const BASE_URL = process.env.PUBMAX_SPEED_BASE_URL ?? "http://127.0.0.1:3200";
const ENGINE = process.env.PUBMAX_SPEED_ENGINE ?? "both";
const PR_URL = process.env.PUBMAX_SPEED_PR_URL ?? "UNKNOWN";
const BASE_HOST = new URL(BASE_URL).hostname;
const TARGET = ["127.0.0.1", "localhost", "::1"].includes(BASE_HOST) ? "local" : "live";
const CHROMIUM_PRICE_PUB = "/pubs/venue-e1srzr";

function profileFor(engine) {
  const profile = engine === "webkit" ? "webkit-phone-unthrottled" : "chromium-4g-4x";
  return `${TARGET}-${profile}${RUNS === 1 ? "-smoke-1run" : ""}`;
}

const journeys = [
  {
    name: "first-priced-pin",
    path: "/map",
    ready: (page) => page.waitForFunction(() => {
      const early = document.querySelector(".mapEarlyButton");
      if (early) {
        const style = getComputedStyle(early);
        if (style.display !== "none" && style.visibility === "visible") return true;
      }
      const probe = window.__pubmaxPaintedMapTapPoints;
      return typeof probe === "function" && probe().some((mark) => Number.isFinite(mark.priceGbp));
    }),
  },
  {
    name: "pub-page",
    path: CHROMIUM_PRICE_PUB,
    ready: (page) => page.locator("main.pubPage h1").first().waitFor({ state: "visible" }),
  },
  {
    name: "search",
    path: "/map",
    ready: async (page) => {
      const search = page.locator(
        '#mapSearchInput, #mobileMapSearchInput, input[type="search"][aria-label="Search pubs"]',
      ).first();
      if (!(await search.isVisible())) await page.getByRole("button", { name: "Search the map" }).click();
      await search.waitFor({ state: "visible" });
      await search.click();
      await search.fill("Friend At Hand");
      await page.getByRole("listbox", { name: "Search suggestions" }).getByRole("option").first().waitFor({ state: "visible" });
    },
  },
  {
    name: "plan",
    path: "/plan",
    ready: (page) => page.locator("main h1").first().waitFor({ state: "visible" }),
  },
  {
    name: "social",
    path: "/social",
    ready: (page) => page.locator("main h1").first().waitFor({ state: "visible" }),
  },
  {
    name: "christmas-walks",
    path: "/crawls",
    ready: async (page) => {
      const mapLink = page.getByRole("link", { name: "Map the Christmas walk", exact: true });
      await mapLink.waitFor({ state: "visible" });
      await mapLink.click();
      await page.waitForURL(/\/map\?mode=build&crawl=london-christmas-walk/);
      await page.locator(".mapCanvasWrap").waitFor({ state: "visible" });
      await page.locator(".mapLoading").waitFor({ state: "hidden" });
      await page.getByRole("button", { name: "Show whole walk", exact: true }).waitFor({ state: "visible" });
    },
  },
];

function median(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function gitHead() {
  try {
    return execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim();
  } catch {
    return "unknown";
  }
}

async function measureJourney(browser, journey, engine) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    serviceWorkers: "block",
  });
  const page = await context.newPage();
  page.setDefaultTimeout(180_000);
  let cdp;
  if (engine === "chromium") {
    cdp = await context.newCDPSession(page);
    await cdp.send("Network.enable");
    await cdp.send("Network.emulateNetworkConditions", {
      offline: false,
      latency: 150,
      downloadThroughput: 200_000,
      uploadThroughput: 75_000,
      connectionType: "cellular4g",
    });
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  }

  const response = await page.goto(new URL(journey.path, BASE_URL).href, { waitUntil: "domcontentloaded" });
  if (!response || !response.ok()) {
    await context.close();
    throw new Error(`${journey.name} returned ${response?.status() ?? "no response"}`);
  }
  await journey.ready(page);
  const durationMs = await page.evaluate(() => performance.now());
  await context.close();
  return durationMs;
}

async function runEngine(engineName) {
  const browserType = engineName === "webkit" ? webkit : chromium;
  const browser = await browserType.launch({ headless: true });
  const results = [];
  try {
    for (const journey of journeys) {
      const samples = [];
      for (let run = 0; run < RUNS; run += 1) {
        samples.push(await measureJourney(browser, journey, engineName));
        console.log(`${engineName} ${journey.name} ${run + 1}/${RUNS}: ${Math.round(samples.at(-1))} ms`);
      }
      results.push({ journey: journey.name, engine: engineName, samples, medianMs: Math.round(median(samples)) });
    }
  } finally {
    await browser.close();
  }
  return results;
}

async function main() {
  if (!Number.isInteger(RUNS) || ![1, 5].includes(RUNS)) throw new Error("PUBMAX_SPEED_RUNS must be 1 or 5");
  if (!["webkit", "chromium", "both"].includes(ENGINE)) throw new Error(`Unknown engine: ${ENGINE}`);
  if (PR_URL !== "UNKNOWN" && !/^https:\/\/github\.com\/[^/]+\/[^/]+\/pull\/\d+$/.test(PR_URL)) {
    throw new Error("PUBMAX_SPEED_PR_URL must be a full GitHub pull request URL");
  }

  const engines = ENGINE === "both" ? ["webkit", "chromium"] : [ENGINE];
  const allResults = [];
  for (const engine of engines) allResults.push(...await runEngine(engine));

  const head = gitHead();
  const date = new Date().toISOString();
  await mkdir(path.dirname(RESULTS), { recursive: true });
  let priorResults = "";
  try {
    priorResults = await readFile(RESULTS, "utf8");
  } catch {
    await appendFile(RESULTS, "# PubMax speed journey medians\n\n| measured at (UTC) | commit | journey | profile | metric | samples (ms) | before median (ms) | after median (ms) | change (ms) | PR |\n|---|---|---|---|---|---|---:|---:|---:|---|\n");
  }
  const previous = new Map();
  for (const line of priorResults.split("\n").reverse()) {
    if (!line.startsWith("|")) continue;
    const fields = line.split("|").map((field) => field.trim());
    if (fields.length < 11 || fields[3] === "journey") continue;
    const key = `${fields[3]}:${fields[4]}`;
    if (!previous.has(key) && Number.isFinite(Number(fields[8]))) previous.set(key, Number(fields[8]));
  }
  const lines = allResults.map(({ journey, engine, medianMs, samples }) => {
    const profile = profileFor(engine);
    const before = previous.get(`${journey}:${profile}`);
    const change = before === undefined ? "UNKNOWN" : String(medianMs - before);
    return `| ${date} | ${head} | ${journey} | ${profile} | journey-ready (ms) | ${samples.map(Math.round).join(", ")} | ${before ?? "UNKNOWN"} | ${medianMs} | ${change} | ${PR_URL} |`;
  });
  await appendFile(RESULTS, `${lines.join("\n")}\n`);
  console.log("\nMedian journey-ready times");
  for (const { journey, engine, medianMs } of allResults) {
    const profile = profileFor(engine);
    console.log(`${journey} (${profile}): ${medianMs} ms`);
  }
  console.log(`Appended ${lines.length} rows to ${path.relative(ROOT, RESULTS)}.`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
