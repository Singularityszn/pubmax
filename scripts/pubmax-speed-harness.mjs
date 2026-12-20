#!/usr/bin/env node

// Usage, measurement profiles and result interpretation: ../README.md#quick-start.
// --first-frame records three Chromium map visits. Add --tap-pin to check the last visit's selection.
// --phone-probe prints the same marks for a phone inspector.

import { appendFile, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { performance } from "node:perf_hooks";
import path from "node:path";
import process from "node:process";
import { chromium, webkit } from "@playwright/test";
import { normalizeCommitSha } from "../lib/buildInfo.mjs";
import { observeFirstPricedPin } from "./speedFirstPin.mjs";
import { readMapFrame, recordMapVisits, tapPricedPin } from "./speedMapFrame.mjs";

const ROOT = process.cwd();
const RESULTS = path.join(ROOT, "data/pubmax-speed/results.md");
const RUNS = Number(process.env.PUBMAX_SPEED_RUNS ?? 5);
const BASE_URL = process.env.PUBMAX_SPEED_BASE_URL ?? "http://127.0.0.1:3200";
const ENGINE = process.env.PUBMAX_SPEED_ENGINE ?? "both";
const PR_URL = process.env.PUBMAX_SPEED_PR_URL ?? "UNKNOWN";
const BASE_HOST = new URL(BASE_URL).hostname;
const TARGET = ["127.0.0.1", "localhost", "::1"].includes(BASE_HOST) ? "local" : "live";
const CHROMIUM_PRICE_PUB = "/pubs/venue-e1srzr";
const METRIC = "journey-ready-v3 (ms)";

function profileFor(engine) {
  const profile = engine === "webkit" ? "webkit-phone-unthrottled" : "chromium-4g-4x";
  return `${TARGET}-${profile}${RUNS === 1 ? "-smoke-1run" : ""}`;
}

const journeys = [
  {
    name: "first-priced-pin",
    path: "/map",
    ready: (page) => page.waitForFunction(() => window.__speedFirstPricedPin != null),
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
        '#mapSearchInput, #mobileMapSearchInput',
      ).first();
      if (!(await search.isVisible())) await page.getByRole("button", { name: "Search the map" }).click();
      await search.waitFor({ state: "visible" });
      await search.click();
      await search.fill("Friend At Hand");
      await search.and(page.locator('[aria-busy="false"]')).waitFor({ state: "visible" });
      await page.getByRole("listbox", { name: "Search suggestions" })
        .getByRole("option").filter({ has: page.getByText(/^Friend At Hand$/i) }).first().waitFor({ state: "visible" });
    },
  },
  {
    name: "plan",
    path: "/plan",
    ready: async (page) => {
      await page.locator("details.planMore > summary").click();
      await page.getByRole("button", { name: "Suggest pubs", exact: true }).click();
      await page.waitForFunction(() =>
        [...document.querySelectorAll("#plan-describe-first-query")].some((input) =>
          input instanceof HTMLInputElement && !input.readOnly && !input.disabled
          && input.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }),
        ),
      );
    },
  },
  {
    name: "social",
    path: "/social",
    ready: (page) => page.waitForFunction(() => {
      const main = document.querySelector("main.socialPage");
      return Boolean(main?.querySelector(".socialDoor .socialLondonEmpty"))
        && !main.querySelector('[aria-busy="true"], .socialFeedError, .socialDoorSlot[role="alert"]');
    }),
  },
  {
    name: "christmas-walks",
    path: "/map?mode=build&crawl=london-christmas-walk",
    optional: true,
    ready: async (page) => {
      await page.locator(".mapCanvasWrap").waitFor({ state: "visible" });
      await page.waitForFunction(() => !document.querySelector(".mapSkeleton, .mapLoading, .curatedWalkOpening"));
      await page.getByRole("button", { name: "Show whole walk", exact: true }).waitFor({ state: "visible" });
    },
  },
];

function median(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

async function targetHead() {
  try {
    const response = await fetch(new URL("/api/version", BASE_URL), {
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) return "UNKNOWN";
    const { gitCommitSha } = await response.json();
    return normalizeCommitSha(gitCommitSha) ?? "UNKNOWN";
  } catch {
    return "UNKNOWN";
  }
}

async function phonePage(browser, engine, serviceWorkers = "block") {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    serviceWorkers,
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

  return { context, page, cdp };
}

async function recordFirstFrame() {
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE });
  try {
    const { page, cdp } = await phonePage(browser, "chromium", "allow");
    const head = await targetHead();
    await mkdir("artifacts", { recursive: true });
    const dir = await mkdtemp("artifacts/map-first-frame-");
    console.log(`Map evidence for ${head} in ${dir}`);
    await recordMapVisits(page, cdp, new URL("/map", BASE_URL), async (visit) => {
      const name = path.join(dir, visit.visit);
      const data = { head, profile: "chromium-4g-4x", browser: browser.version(), ...visit };
      await writeFile(name + ".json", JSON.stringify(data, null, 2) + "\n");
      await page.screenshot({ path: name + ".png" });
      const time = visit.constructedToFrameMs === null ? "no render mark" : `${visit.constructedToFrameMs} ms from construction`;
      console.log(visit.visit, time, visit.fallback ?? "no fallback", { price: visit.pricedPinMs, toolbar: visit.toolbarMs });
    });
    if (process.argv.includes("--tap-pin")) {
      const tap = await tapPricedPin(page);
      await writeFile(path.join(dir, "tap.json"), JSON.stringify({ head, ...tap }, null, 2) + "\n");
      await page.screenshot({ path: path.join(dir, "tap.png") });
      console.log("Price tap", tap);
    }
  } finally {
    await browser.close();
  }
}

async function measureJourney(browser, journey, engine) {
  const { context, page } = await phonePage(browser, engine);
  try {
    if (journey.name === "first-priced-pin") await page.addInitScript(observeFirstPricedPin);
    const startedAt = performance.now();
    const response = await page.goto(new URL(journey.path, BASE_URL).href, { waitUntil: "domcontentloaded" });
    if (journey.optional && [404, 410].includes(response?.status())) return null;
    if (!response || !response.ok()) {
      throw new Error(`${journey.name} returned ${response?.status() ?? "no response"}`);
    }
    await journey.ready(page);
    if (journey.name === "first-priced-pin") {
      const timing = await page.evaluate(() => ({ pin: window.__speedFirstPricedPin, html: window.__speedEarlyHtmlPrice ?? null }));
      console.log(`${engine} early-html-price: ${timing.html === null ? "unavailable" : `${Math.round(timing.html)} ms`}`);
      return timing.pin;
    }
    return performance.now() - startedAt;
  } catch (error) {
    if (journey.optional && error.name === "TimeoutError") return null;
    throw error;
  } finally {
    await context.close();
  }
}

async function runEngine(engineName) {
  const browserType = engineName === "webkit" ? webkit : chromium;
  const browser = await browserType.launch({ headless: true });
  const results = [];
  try {
    for (const journey of journeys) {
      const samples = [];
      for (let run = 0; run < RUNS; run += 1) {
        const durationMs = await measureJourney(browser, journey, engineName);
        if (durationMs === null) {
          samples.length = 0;
          console.log(`${engineName} ${journey.name}: NOT AVAILABLE`);
          break;
        }
        samples.push(durationMs);
        console.log(`${engineName} ${journey.name} ${run + 1}/${RUNS}: ${Math.round(samples.at(-1))} ms`);
      }
      results.push({ journey: journey.name, engine: engineName, samples, medianMs: samples.length ? Math.round(median(samples)) : null });
    }
  } finally {
    await browser.close();
  }
  return results;
}

async function main() {
  if (process.argv.includes("--phone-probe")) return console.log(`(${readMapFrame.toString()})()`);
  if (process.argv.includes("--first-frame")) return recordFirstFrame();
  if (!Number.isInteger(RUNS) || ![1, 5].includes(RUNS)) throw new Error("PUBMAX_SPEED_RUNS must be 1 or 5");
  if (!["webkit", "chromium", "both"].includes(ENGINE)) throw new Error(`Unknown engine: ${ENGINE}`);
  if (PR_URL !== "UNKNOWN" && !/^https:\/\/github\.com\/[^/]+\/[^/]+\/pull\/\d+$/.test(PR_URL)) {
    throw new Error("PUBMAX_SPEED_PR_URL must be a full GitHub pull request URL");
  }

  const engines = ENGINE === "both" ? ["webkit", "chromium"] : [ENGINE];
  const head = await targetHead();
  const allResults = [];
  for (const engine of engines) allResults.push(...await runEngine(engine));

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
    if (fields.length < 11 || fields[5] !== METRIC) continue;
    const key = `${fields[3]}:${fields[4]}`;
    if (!previous.has(key) && Number.isFinite(Number(fields[8]))) previous.set(key, Number(fields[8]));
  }
  const lines = allResults.map(({ journey, engine, medianMs, samples }) => {
    const profile = profileFor(engine);
    const before = previous.get(`${journey}:${profile}`);
    if (medianMs === null) {
      return `| ${date} | ${head} | ${journey} | ${profile} | ${METRIC} | NOT AVAILABLE | ${before ?? "UNKNOWN"} | NOT AVAILABLE | UNKNOWN | ${PR_URL} |`;
    }
    const change = before === undefined ? "UNKNOWN" : String(medianMs - before);
    return `| ${date} | ${head} | ${journey} | ${profile} | ${METRIC} | ${samples.map(Math.round).join(", ")} | ${before ?? "UNKNOWN"} | ${medianMs} | ${change} | ${PR_URL} |`;
  });
  await appendFile(RESULTS, `${lines.join("\n")}\n`);
  console.log("\nMedian journey-ready times");
  for (const { journey, engine, medianMs } of allResults) {
    const profile = profileFor(engine);
    console.log(`${journey} (${profile}): ${medianMs === null ? "NOT AVAILABLE" : `${medianMs} ms`}`);
  }
  console.log(`Appended ${lines.length} rows to ${path.relative(ROOT, RESULTS)}.`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
