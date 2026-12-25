import { expect, test, type Locator, type Page } from "@playwright/test";

// The landmark story, in the frame each width already owns.
//
// Captain's 390 shot, 2026-09-05: the story was a card the canvas pinned over
// the map. Its title sat under the chip row, pins and prices showed through
// its edges, its last "Story pubs nearby" rows disappeared under the planning
// pill and the dock, the hero was a broken-image glyph with the credit bar
// still under it, and every row repeated "straight-line". The story is now the
// phone's shared bottom sheet (the landmark's name in the chrome, the body
// scrolling above the tab bar) and the desktop's left drawer (the planner's
// frame, whose lane the toolbar already leaves).
//
// Everything here is DOM: the sheet, its header, its rows. The story is opened
// by ?landmark=, the shareable URL PubMap seeds from, so no canvas pin is ever
// tapped. Every Wikimedia host is aborted, so the hero is exercised in its
// failed state on purpose: the fallback paints and the credit is gone.
//
// House style: web-first assertions, no waitForTimeout, geometry read with
// getBoundingClientRect and elementFromPoint rather than inferred from CSS.

const LANDMARK_URL = "/map?landmark=covent-garden";
const LANDMARK_NAME = "Covent Garden";

async function preparePage(page: Page): Promise<void> {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.route("https://pubmaxx-e2e.supabase.co/**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: "{}",
    }),
  );
  await page.routeWebSocket("wss://pubmaxx-e2e.supabase.co/realtime/v1/websocket**", () => {});
  // A hero that cannot load. Every host the Special:FilePath chain can land on.
  for (const host of ["commons", "upload", "thumb"]) {
    await page.route(`https://${host}.wikimedia.org/**`, (route) => route.abort());
  }
  await page.addInitScript(() => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.localStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
  });
}

function watchPageErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  return errors;
}

/**
 * The names on the story's nearby list, once the list has stopped moving.
 *
 * The rows re-rank as venue shards land, and a re-rank REPLACES the buttons,
 * so a click that starts a frame before one lands on a detached element and
 * the pub never opens. Two consecutive identical reads is the settle.
 */
async function settledStoryPubNames(storyPortal: Locator): Promise<string[]> {
  let previous = "";
  let settled = "";
  await expect
    .poll(
      async () => {
        const names = (await storyPortal.locator(".landmarkStoryPubName").allInnerTexts())
          .map((name) => name.trim())
          .filter(Boolean)
          .join("|");
        const stable = names.length > 0 && names === previous;
        previous = names;
        if (stable) settled = names;
        return stable;
      },
      { timeout: 45_000, intervals: [400] },
    )
    .toBe(true);
  return settled.split("|");
}

/**
 * Open the story's nearest pub and return the name that was tapped.
 *
 * A settled list can still re-rank: the opening shards can hold the list still
 * for a second before the nearer pubs land, so a name read before the tap can
 * name a row that is gone. Each attempt reads the first row's name afresh and
 * taps that name with a short budget, so a gone row fails the attempt fast and
 * the next attempt reads the list again.
 */
async function openStoryPub(storyPortal: Locator, venuePortal: Locator): Promise<string> {
  let pubName = "";
  await expect(async () => {
    if ((await venuePortal.count()) === 0) {
      pubName = (await storyPortal.locator(".landmarkStoryPubName").first().innerText({ timeout: 4_000 })).trim();
      const row = storyPortal.locator(".landmarkStoryPubs button").filter({ hasText: pubName }).first();
      await row.click({ timeout: 4_000 });
    }
    await expect(venuePortal).toBeVisible({ timeout: 4_000 });
  }).toPass({ timeout: 45_000 });
  return pubName;
}

test("phone 390: a pub opened from the story has the story as its Back", async ({ page }) => {
  // verify-preview-4, J02: The White Lion, opened from the Covent Garden
  // story, landed on /map?sel=… and browser Back then landed on a bare /map
  // with nothing open. The story is a trail surface now
  // (components/map/pubmap/useMapSurfaceNavigation.ts), so the venue sheet
  // offers "Back to Covent Garden" and the browser's Back is the same journey.
  test.slow();
  const errors = watchPageErrors(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await preparePage(page);
  await page.goto(LANDMARK_URL);

  const storyPortal = page.locator('.mobileSheetPortal[data-sheet-kind="landmark"]');
  await expect(storyPortal).toBeVisible({ timeout: 30_000 });
  const rows = storyPortal.locator(".landmarkStoryPubs button");
  await expect(rows.first()).toBeVisible({ timeout: 45_000 });
  // The nearby rows re-rank as venue shards land, so the pub is addressed by
  // the NAME read off the list at the tap rather than by "first", or the row
  // that was tapped and the row that was read can be two different pubs - and a
  // tap mid-re-rank lands on a button that is no longer in the document.
  await settledStoryPubNames(storyPortal);
  const venuePortal = page.locator('.mobileSheetPortal[data-sheet-kind="venue"]');
  const pubName = await openStoryPub(storyPortal, venuePortal);
  await expect(venuePortal.locator(".mobileSharedSheetHeader h2")).toHaveText(pubName);
  await expect(venuePortal).toHaveAttribute("data-surface-back", `Back to ${LANDMARK_NAME}`);
  await expect.poll(() => new URL(page.url()).searchParams.get("sel")).not.toBeNull();
  // The venue pick retires the story on screen; one sheet at a time.
  await expect(storyPortal).toHaveCount(0);

  // The sheet's own Back is the story, with its name in the chrome.
  await page.getByRole("button", { name: `Back to ${LANDMARK_NAME}` }).click();
  await expect(storyPortal).toBeVisible({ timeout: 30_000 });
  await expect(storyPortal.locator(".mobileSharedSheetHeader h2")).toHaveText(LANDMARK_NAME);
  await expect.poll(() => new URL(page.url()).searchParams.get("sel")).toBeNull();
  await expect.poll(() => new URL(page.url()).searchParams.get("landmark")).toBe("covent-garden");

  // And so is the browser's Back, from the pub opened a second time.
  await settledStoryPubNames(storyPortal);
  const reopenedName = await openStoryPub(storyPortal, venuePortal);
  await expect(venuePortal.locator(".mobileSharedSheetHeader h2")).toHaveText(reopenedName);
  await page.goBack();
  await expect(storyPortal).toBeVisible({ timeout: 30_000 });
  await expect(storyPortal.locator(".mobileSharedSheetHeader h2")).toHaveText(LANDMARK_NAME);

  expect(errors).toEqual([]);
});
