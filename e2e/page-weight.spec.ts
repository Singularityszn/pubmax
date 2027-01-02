import { appendFileSync, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type Browser } from "@playwright/test";

import { PERFORMANCE_BUDGETS, type BudgetMethod } from "../lib/performanceBudgets";
import { installAuthDoubles, seedSignedIn } from "./helpers/authDoubles";
import { installDeterministicMapBasemap } from "./helpers/mapNetworkFixtures";
import { loadPerfRoute, measurePerfRedirect, preparePerfPage, readPageCosts, waitForQuietNetwork, type PerfRoute } from "./helpers/perfMeasurement";

// The page weight check (docs/PERFORMANCE_BUDGETS.md, "The page weight check").
// It counts all the script a page downloads for itself: its own code and the
// analytics. It waits for the page's own events and not for a clock, so the
// figure does not depend on the speed of the runner. There is no throttle and
// each page loads once.
const METHOD: BudgetMethod = {
  ...PERFORMANCE_BUDGETS.method,
  cpuThrottleRate: 1,
  thirdPartyBlocked: false,
  network: { ...PERFORMANCE_BUDGETS.method.network, profile: "loopback", quietMs: 1_000, streamAfterMs: 2_000 },
};
// A limit further than this above its page is lowered in the same change.
const LOOSE_KB = 20;
// Thirteen at once took 24 s of the 30 s test limit with the processor eight times slower.
const AT_ONCE = 7;
const BUDGET_FILE = "perf/route-budgets.json";
const RECORD = "PAGE_WEIGHT_RECORD=1 npx playwright test e2e/page-weight.spec.ts --project=chromium";

type Row = PerfRoute & { jsDecodedKB: number; weighedKB?: number; redirectsTo?: string; pinReady?: { path: string }; settledPath?: string };
const PAGES = (PERFORMANCE_BUDGETS.routes as Row[]).filter((route) => !route.redirectsTo);
const REDIRECTS = (PERFORMANCE_BUDGETS.routes as Row[]).filter((route): route is Row & { redirectsTo: string } => Boolean(route.redirectsTo));
// The map draws with the processor in this browser, and a busy one delays its pins. It is weighed alone.
const pinPaths = new Set(PAGES.flatMap((route) => route.pinReady ? [route.path, route.pinReady.path] : []));
const GROUPS = PAGES.filter((route) => pinPaths.has(route.path)).map((route) => [route]);
const TOGETHER = PAGES.filter((route) => !pinPaths.has(route.path));
for (let first = 0; first < TOGETHER.length; first += AT_ONCE) GROUPS.push(TOGETHER.slice(first, first + AT_ONCE));
// The pull request check has a build of the base beside this one. Chunk names are content
// hashes, so a file that the base build does not have is new or changed by the pull request.
const BASE_STATIC = process.env.PAGE_WEIGHT_BASE_STATIC;
const STATIC_URL = "/_next/static/";
const weighed = new Map<string, { kb: number; files: string[] }>();
const listScripts = () =>
  (performance.getEntriesByType("resource") as PerformanceResourceTiming[])
    .filter((entry) => entry.name.startsWith(location.origin) && /\.m?js$/.test(new URL(entry.name).pathname))
    .sort((a, b) => b.decodedBodySize - a.decodedBodySize)
    .map((entry) => `${entry.decodedBodySize} ${new URL(entry.name).pathname}`);

async function weigh(browser: Browser, origin: string, route: Row): Promise<void> {
  const context = await browser.newContext({ serviceWorkers: "block" });
  const page = await context.newPage();
  await page.route((url) => url.origin !== origin, (request) => request.abort());
  if (pinPaths.has(route.path)) await installDeterministicMapBasemap(page, { singleRasterTile: true });
  // The reader has asked for less data, so the app warms nothing for a later
  // page (lib/mapWarmup.ts, lib/prefetchVenue.ts). Those warms start on timers. Chrome's own
  // estimate of the connection also changes on a busy runner.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "connection", { value: { effectiveType: "4g", saveData: true } });
  });
  await preparePerfPage(page, origin, METHOD, [route]);
  if (route.account) {
    await installAuthDoubles(page);
    await seedSignedIn(page, "A");
  }
  await loadPerfRoute(page, route);
  if (pinPaths.has(route.path)) await page.waitForFunction(() => performance.getEntriesByName("pubmax:pins-visible").length > 0);
  // Analytics starts when the loaded page is idle (lib/analyticsStartup.ts).
  await page.waitForFunction(() => performance.getEntriesByName("pubmax:analytics-ready").length > 0);
  // Settled: the network is quiet, the page is idle after it, and no script arrived since the last look.
  // A slow link prefetch (_rsc) counts as arriving: the answer names more script.
  let kb = Number.NaN;
  await expect(async () => {
    const quiet = await waitForQuietNetwork(page, METHOD);
    const arriving = quiet.drained ? [] : quiet.stillOpen.filter((url) => /\.m?js(\?|$)|[?&]_rsc=/.test(url));
    await page.evaluate(() => new Promise((idle) => requestIdleCallback(idle)));
    const previous = kb;
    kb = (await page.evaluate(readPageCosts, null)).jsDecodedKB;
    expect(arriving).toEqual([]);
    expect(kb).toBe(previous);
  }).toPass();
  // A page that left its ready state while it settled was weighed as some other screen.
  await expect.soft(page.locator(route.readySelector).first(), `${route.path} no longer shows ${route.readySelector}`).toBeVisible();
  expect(page.url()).toBe(new URL(route.settledPath ?? route.path, origin).href);
  if (pinPaths.has(route.path)) await expect(page.locator("canvas.maplibregl-canvas").first()).toBeVisible();
  weighed.set(route.path, { kb, files: await page.evaluate(listScripts) });
  await context.close();
}

// One worker, in order: the last test judges what the others weighed.
test.describe.configure({ mode: "serial", retries: 0 });

for (const group of GROUPS) {
  test(`weighs ${group.map((route) => route.path).join(" ")}`, async ({ browser, baseURL }) => {
    await Promise.all(group.map((route) => weigh(browser, new URL(baseURL!).origin, route)));
  });
}

test("no page is over its script limit and no limit is loose", async ({ page }) => {
  // A redirect row is not weighed, so the row must be true: a page marked as one would leave the check.
  const notRedirects: string[] = [];
  for (const route of REDIRECTS) {
    await measurePerfRedirect(page, route).catch(() => notRedirects.push(`NOT A REDIRECT ${route.path}: its row says it redirects to ${route.redirectsTo}, so it is not weighed.`));
  }
  const rows = PAGES.map((route) => {
    const measured = weighed.get(route.path)?.kb ?? Number.NaN;
    const limit = route.weighedKB ?? route.jsDecodedKB;
    const over = measured - limit;
    const verdict = !(over <= 0) ? "OVER" : over < -LOOSE_KB ? "LOOSE" : "";
    const was = `${route.weighedKB === undefined ? "ceiling" : "recorded"} ${limit} KB, now ${measured} KB (${over > 0 ? "+" : ""}${over})`;
    return { path: route.path, ceiling: route.jsDecodedKB, recorded: route.weighedKB ?? "", limit, measured, over, verdict, was };
  });
  const cell = (value: string | number, width: number) => String(value).padEnd(width);
  const line = (row: (typeof rows)[number]) =>
    `${cell(row.path, 34)}${cell(row.ceiling, 9)}${cell(row.recorded, 10)}${cell(row.measured, 10)}${cell(row.over > 0 ? `+${row.over}` : row.over, 9)}${row.verdict}`;
  const head = `${cell("route", 34)}${cell("ceiling", 9)}${cell("recorded", 10)}${cell("measured", 10)}${cell("over by", 9)}(KB of script, decoded)`;
  console.log(`[page-weight]\n${head}\n${rows.map(line).join("\n")}`);

  // PAGE_WEIGHT_RECORD=1 writes the measured figures to the file. The ratchet gate refuses one that went up.
  if (process.env.PAGE_WEIGHT_RECORD === "1") {
    const file = JSON.parse(readFileSync(BUDGET_FILE, "utf8")) as { routes: Row[] };
    for (const row of file.routes) {
      const measured = weighed.get(row.path)?.kb;
      if (measured !== undefined) row.weighedKB = measured;
    }
    writeFileSync(BUDGET_FILE, `${JSON.stringify(file, null, 2)}\n`);
  }

  const failed = rows.filter((row) => row.verdict);
  const over = failed.filter((row) => row.verdict === "OVER");
  const named = (files: string[]) => files.map((file) => `${Math.round(Number(file.split(" ")[0]) / 1024)} ${file.split("/").pop()}`);
  const filesOf = (path: string) => weighed.get(path)?.files ?? [];
  // Each build stamps its commit into one chunk, so that file has a new name and its old
  // length. Exclude size matches from the hints only. The page total still counts every file.
  const baseChunks = BASE_STATIC ? join(BASE_STATIC, "chunks") : "";
  const baseLengths = new Set(over.length && BASE_STATIC && existsSync(baseChunks) ? readdirSync(baseChunks).map((name) => statSync(join(baseChunks, name)).size) : []);
  const changed = (path: string) =>
    named(filesOf(path).filter((file) =>
      BASE_STATIC && baseLengths.size && file.includes(STATIC_URL) && !existsSync(join(BASE_STATIC, file.split(STATIC_URL)[1])) && !baseLengths.has(Number(file.split(" ")[0]))));
  const example = over[0] && (changed(over[0].path)[0] ?? named(filesOf(over[0].path))[0])?.split(" ")[1].replace(/\.js$/, "");
  const findings = [
    ...failed.map((row) => row.verdict === "OVER"
      ? `OVER ${row.path}: ${row.was}. ${baseLengths.size ? `New or changed script on this page (KB, file): ${changed(row.path).join(", ") || "no new chunk identified"}. ` : ""}` +
        `Bring the page back to ${row.limit} KB. A raise needs the captain's word.`
      : `LOOSE ${row.path}: ${row.was}. Lower the record in the same change: ${RECORD}`),
    ...(over.length > 0
      ? [`HOW TO FIX OVER: load the new script after the first view (next/dynamic or import()), or do the work on the server. To name the modules in a file: ` +
          `NEXT_DIST_DIR=.next-analyze npx next analyze --output && npx next analyze export --dist-dir .next-analyze --route "${over[0].path}" | grep ${example} ` +
          `(the route is the page's pattern, such as /pubs/[id]).`]
      : []),
    ...notRedirects,
  ];
  // A pull request shows these lines on its checks page.
  if (process.env.GITHUB_ACTIONS) for (const finding of findings) console.log(`::error title=Page weight::${finding}`);
  if (process.env.GITHUB_STEP_SUMMARY && findings.length > 0) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Page weight\n\n${findings.map((finding) => `- ${finding}`).join("\n")}\n\n`);
  const files = failed.map((row) => `${row.path} downloads (KB, file): ${named(filesOf(row.path)).join(", ")}`);
  expect(findings, `${findings.join("\n")}\n\n${head}\n${failed.map(line).join("\n")}\n\n${files.join("\n")}`).toEqual([]);
});
