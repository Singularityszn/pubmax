import { test, expect, type Page } from "@playwright/test";

import { installAuthDoubles, seedSignedIn } from "@/e2e/helpers/authDoubles";
import { expectHydrated, expectStreamedPageSettled } from "@/e2e/helpers/streamedPage";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
  });
});

// Social-loop E2E (cc_plan2 §8/§9/§11). A READ-ONLY journey through the durable
// social surfaces: Social (canonical, /feed 308s here), pint permalink, crawl
// poster. It asserts the loop RENDERS correctly WITHOUT mutating anything: it
// never POSTs a drop/reaction/comment, so it is safe against the production
// Supabase env that `next start` boots with.
//
// Style matches e2e/smoke.spec.ts: watchPageErrors on deterministic surfaces,
// status-200 + a stable selector + errors.toEqual([]). No waitForTimeout
// sleeps anywhere; only web-first (auto-retrying) assertions.

// Collect uncaught page errors so a single console-fatal fails the run loudly.
function watchPageErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(err.message));
  return errors;
}

// A raw internal venue id looks like "venue-16pnwmm". The feed's honesty
// guarantee (§9) is that a card links the pub by NAME, never leaking this id as
// visible text. This regex must NOT match the rendered venue link text.
const RAW_VENUE_ID = /^venue-[a-z0-9]+$/;

function publicDropFixture() {
  return {
    id: "bfe4a00a-85b4-4892-b404-7d93b2d8d167", venueId: "venue-eltcmh",
    venueName: "The Blackfriar", venueMapUrl: "/map?sel=venue-eltcmh", handle: "testdrinker",
    drink: "Lager", priceGbp: 4.5, passedDownNote: "", era: "", provenance: "contributor",
    status: "visible", visibility: "public", createdAt: new Date().toISOString(),
    pintPhotoUrl: null, venuePhotoUrl: null,
  };
}

// ---------------------------------------------------------------------------
// Discover's settled empty community board is omitted. Controlled public reads
// exercise empty and populated states. Populated rows name the pub and open its
// map selection. These cases make no writes.
for (const hasDrops of [false, true]) {
  test(`discover recently logged prices ${hasDrops ? "name and open the pub" : "omit the settled empty board"}`, async ({ page }) => {
    const errors = watchPageErrors(page);
    let dropReads = 0;
    await page.route("**/api/pint-drops**", (route) => {
      dropReads += 1;
      return route.fulfill({ json: { drops: hasDrops ? [publicDropFixture()] : [] } });
    });
    // Discover needs a claimed account.
    await installAuthDoubles(page);
    await seedSignedIn(page, "A");
    const response = await page.goto("/social?tab=discover");
    expect(response?.status()).toBe(200);
    // The board reads wait for the lazy-load anchor (lib/discoverLazy.ts).
    await expectStreamedPageSettled(page);
    const analysisAnchor = page.locator(".discoverAnalysisAnchor");
    await expectHydrated(analysisAnchor);
    await analysisAnchor.scrollIntoViewIfNeeded();
    await expect.poll(() => dropReads).toBeGreaterThan(0);
    const board = page.getByRole("region", { name: "Cheap pints", exact: true });
    if (hasDrops) {
      const link = board.locator(".tonightBoard .tonightPub").first();
      await expect(link).toHaveText("The Blackfriar");
      expect((await link.innerText()).trim()).not.toMatch(RAW_VENUE_ID);
      await expect(link).toHaveAttribute("href", "/map?sel=venue-eltcmh");
      await link.click();
      await expect(page).toHaveURL(/\/map\?sel=venue-eltcmh$/);
      await expect(page.getByRole("heading", { name: "The Blackfriar", exact: true })).toBeVisible();
    } else {
      await expect(board).toHaveCount(0);
      await expect(page.locator("#tonight-title")).toHaveCount(0);
      await expect(page.getByRole("heading", { name: "UK cities, ranked", exact: true })).toHaveCount(0);
    }
    expect(errors).toEqual([]);
  });
}
