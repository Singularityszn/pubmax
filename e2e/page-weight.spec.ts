import { expect, test } from "@playwright/test";

import { PERFORMANCE_BUDGETS, type BudgetMethod } from "../lib/performanceBudgets";
import { installAuthDoubles, seedSignedIn } from "./helpers/authDoubles";
import { loadPerfRoute, preparePerfPage, readPageCosts, waitForQuietNetwork } from "./helpers/perfMeasurement";

// The page weight check (docs/PERFORMANCE_BUDGETS.md, "The page weight check").
// It counts every script a page asks for until its network is quiet for one
// second. The count does not depend on the speed of the runner, so there is no
// throttle and each page loads once.
const METHOD: BudgetMethod = {
  ...PERFORMANCE_BUDGETS.method,
  cpuThrottleRate: 1,
  thirdPartyBlocked: false,
  network: { ...PERFORMANCE_BUDGETS.method.network, profile: "loopback", quietMs: 1_000, streamAfterMs: 2_000 },
};
// A ceiling further than this above its page is lowered in the same change.
const LOOSE_KB = 20;
const PAGES = PERFORMANCE_BUDGETS.routes.filter((route) => !route.redirectsTo);
const familyOf = (path: string) => `/${path.split("/").filter(Boolean)[0] ?? ""}`;

test.use({ serviceWorkers: "block" });
// One worker, in order: the last test judges what the others weighed.
test.describe.configure({ mode: "serial", retries: 0 });

const weighed = new Map<string, number>();

for (const route of PAGES) {
  test(`weighs ${route.path}`, async ({ page, baseURL }) => {
    const origin = new URL(baseURL!).origin;
    await page.route((url) => url.origin !== origin, (request) => request.abort());
    await preparePerfPage(page, origin, METHOD);
    if (route.account) {
      await installAuthDoubles(page);
      await seedSignedIn(page, "A");
    }
    await loadPerfRoute(page, route);
    await waitForQuietNetwork(page, METHOD);
    weighed.set(route.path, (await page.evaluate(readPageCosts, null)).jsDecodedKB);
  });
}

test("no page is over its script ceiling and no ceiling is loose", async ({ request }) => {
  const sitemap = await (await request.get("/sitemap.xml")).text();
  const budgeted = new Set(PERFORMANCE_BUDGETS.routes.map((route) => familyOf(route.path)));
  const unbudgeted = [...new Set([...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => familyOf(new URL(match[1]).pathname)))]
    .filter((family) => !budgeted.has(family));

  const rows = PAGES.map((route) => {
    const measured = weighed.get(route.path) ?? Number.NaN;
    const over = measured - route.jsDecodedKB;
    const verdict = !(over <= 0) ? "OVER" : over < -LOOSE_KB ? "LOOSE" : "";
    return { path: route.path, ceiling: route.jsDecodedKB, measured, over, verdict };
  });
  const cell = (value: string | number, width: number) => String(value).padEnd(width);
  const line = (row: (typeof rows)[number]) =>
    `${cell(row.path, 34)}${cell(row.ceiling, 9)}${cell(row.measured, 10)}${cell(row.over > 0 ? `+${row.over}` : row.over, 9)}${row.verdict}`;
  const head = `${cell("route", 34)}${cell("ceiling", 9)}${cell("measured", 10)}${cell("over by", 9)}(KB of script, decoded)`;
  console.log(`[page-weight]\n${head}\n${rows.map(line).join("\n")}`);

  const failed = rows.filter((row) => row.verdict);
  expect(
    [...failed.map((row) => `${row.verdict} ${row.path}`), ...unbudgeted.map((family) => `NO ROW ${family}`)],
    `OVER: make the page lighter. A higher ceiling needs the measured figure, a ceilingRaises record and the captain's word. ` +
      `LOOSE: the ceiling is more than ${LOOSE_KB} KB above the page, so set jsDecodedKB to the measured figure in perf/route-budgets.json. ` +
      `NO ROW: the sitemap lists a family that has no row there.\n\n${head}\n${failed.map(line).join("\n")}`,
  ).toEqual([]);
});
