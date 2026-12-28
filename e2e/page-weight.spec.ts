import { readFileSync, writeFileSync } from "node:fs";

import { expect, test, type Browser } from "@playwright/test";

import { IDLE_TAB_WARM_DELAY_MS } from "../lib/idleTabWarm";
import { PERFORMANCE_BUDGETS, type BudgetMethod } from "../lib/performanceBudgets";
import { installAuthDoubles, seedSignedIn } from "./helpers/authDoubles";
import { loadPerfRoute, preparePerfPage, readPageCosts, waitForQuietNetwork, type PerfRoute } from "./helpers/perfMeasurement";

// The page weight check (docs/PERFORMANCE_BUDGETS.md, "The page weight check").
// It counts the script a page starts while it has the network to itself: up
// to the moment the idle tab warm may begin (lib/idleTabWarm.ts). The warm can
// not start before that moment and a page starts its own script long before
// it, so the figure does not depend on the speed of the runner. There is no
// throttle and each page loads once.
const METHOD: BudgetMethod = {
  ...PERFORMANCE_BUDGETS.method,
  cpuThrottleRate: 1,
  thirdPartyBlocked: false,
  network: { ...PERFORMANCE_BUDGETS.method.network, profile: "loopback", quietMs: 1_000, streamAfterMs: 2_000 },
};
// A limit further than this above its page is lowered in the same change.
const LOOSE_KB = 20;
const AT_ONCE = 13;
const BUDGET_FILE = "perf/route-budgets.json";

type Row = PerfRoute & { jsDecodedKB: number; weighedKB?: number; redirectsTo?: string; pinReady?: unknown };
const PAGES = (PERFORMANCE_BUDGETS.routes as Row[]).filter((route) => !route.redirectsTo);
// The map draws with the processor in this browser, and a busy one delays its pins. It is weighed alone.
const GROUPS = PAGES.filter((route) => route.pinReady).map((route) => [route]);
const TOGETHER = PAGES.filter((route) => !route.pinReady);
for (let first = 0; first < TOGETHER.length; first += AT_ONCE) GROUPS.push(TOGETHER.slice(first, first + AT_ONCE));
const familyOf = (path: string) => `/${path.split("/").filter(Boolean)[0] ?? ""}`;
const weighed = new Map<string, number>();

async function weigh(browser: Browser, origin: string, route: Row): Promise<void> {
  const context = await browser.newContext({ serviceWorkers: "block" });
  const page = await context.newPage();
  await page.route((url) => url.origin !== origin, (request) => request.abort());
  // The app downloads less on a slow connection, and Chrome's estimate of the
  // connection drops on a busy runner. Every page is weighed on a fast one.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "connection", { value: { effectiveType: "4g", saveData: false } });
  });
  await preparePerfPage(page, origin, METHOD, [route]);
  if (route.account) {
    await installAuthDoubles(page);
    await seedSignedIn(page, "A");
  }
  await loadPerfRoute(page, route);
  // The map starts its panels when its pins show, so its time runs from there.
  if (route.pinReady) await page.waitForFunction(() => performance.getEntriesByName("pubmax:pins-visible").length > 0);
  const cut = await page.evaluate(({ ownMs, fromPins }) => {
    const [navigation] = performance.getEntriesByType("navigation") as PerformanceNavigationTiming[];
    const [pins] = fromPins ? performance.getEntriesByName("pubmax:pins-visible") : [];
    return Math.max(navigation.loadEventStart, pins?.startTime ?? 0) + ownMs;
  }, { ownMs: IDLE_TAB_WARM_DELAY_MS, fromPins: Boolean(route.pinReady) });
  await page.waitForFunction((cutMs) => performance.now() > cutMs, cut);
  const quiet = await waitForQuietNetwork(page, METHOD);
  expect(quiet.drained ? [] : quiet.stillOpen.filter((url) => /\.m?js(\?|$)/.test(url)), `${route.path} still downloads script`).toEqual([]);
  weighed.set(route.path, (await page.evaluate(readPageCosts, cut)).jsDecodedKB);
  await context.close();
}

// One worker, in order: the last test judges what the others weighed.
test.describe.configure({ mode: "serial", retries: 0 });

for (const group of GROUPS) {
  test(`weighs ${group.map((route) => route.path).join(" ")}`, async ({ browser, baseURL }) => {
    await Promise.all(group.map((route) => weigh(browser, new URL(baseURL!).origin, route)));
  });
}

test("no page is over its script limit and no limit is loose", async ({ request }) => {
  const sitemap = await (await request.get("/sitemap.xml")).text();
  const listed = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => new URL(match[1]).pathname);
  const budgeted = new Set(PERFORMANCE_BUDGETS.routes.map((route) => familyOf(route.path)));
  const unbudgeted = [...new Set(listed.map(familyOf))].filter((family) => !budgeted.has(family));
  const rows = PAGES.map((route) => {
    const measured = weighed.get(route.path) ?? Number.NaN;
    const over = measured - (route.weighedKB ?? route.jsDecodedKB);
    const verdict = !(over <= 0) ? "OVER" : over < -LOOSE_KB ? "LOOSE" : "";
    return { path: route.path, ceiling: route.jsDecodedKB, recorded: route.weighedKB ?? "", measured, over, verdict };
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
      const measured = weighed.get(row.path);
      if (measured === undefined) continue;
      if (measured > row.jsDecodedKB) row.weighedKB = measured;
      else delete row.weighedKB;
    }
    writeFileSync(BUDGET_FILE, `${JSON.stringify(file, null, 2)}\n`);
  }

  const failed = rows.filter((row) => row.verdict);
  expect(
    [...failed.map((row) => `${row.verdict} ${row.path}`), ...unbudgeted.map((family) => `NO ROW ${family}`)],
    `OVER: the page downloads more script than its limit. The limit is "recorded" (weighedKB) or, without one, the ceiling. Make the page lighter. ` +
      `LOOSE: the limit is more than ${LOOSE_KB} KB above the page. Lower weighedKB to the measured figure in ${BUDGET_FILE}, or delete it when the page is at or under its ceiling. ` +
      `NO ROW: the sitemap lists a family that has no row there.\n\n${head}\n${failed.map(line).join("\n")}`,
  ).toEqual([]);
});
