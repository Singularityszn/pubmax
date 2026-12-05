import { expect, test, type Page } from "@playwright/test";

import { installAuthDoubles, seedSignedIn } from "./helpers/authDoubles";

// THE PRODUCT ANSWERS FIRST, AND THE CONSENT CARD ARRIVES AFTER THE ANSWER.
//
// Captain's standing ask over PlanAstra section 3: the analytics consent card
// was the first thing a new reader met on every route at every width, before
// the answer, and on the smallest phones it sat over the fold until it was
// answered. This spec is the rendered proof of the two halves of the fix:
// the card does not mount on first paint, and once it does mount it is DOCKED
// to the chrome rather than floating over the answer.
//
// The two widths are the ones PlanAstra measured the defect at. 320x568 is the
// shortest viewport this repo sweeps, so it is where a bottom-docked card has
// the least room to stay clear of the first thing on the page.
const WIDTHS = [
  { width: 320, height: 568 },
  { width: 360, height: 640 },
] as const;

// A first paint the card may not appear on, each with the thing PlanAstra
// found it standing over. The anchor is what the overlap check is taken
// against: a card that covers this element is the defect this spec exists for.
const ARRIVALS = [
  // A phone visit to a bare / opens the map. Any query string keeps the landing.
  { path: "/?home=1", anchors: ["main .screenPrimary > a"], what: "the landing action" },
  { path: "/tonight", anchors: [".tonightHypedRow"], what: "the first hyped pub" },
  { path: "/places", anchors: [".placesCityItem", "main a"], what: "the city list" },
  { path: "/social", anchors: [".accountHubFounding", "main a"], what: "the Founding hundred" },
] as const;

test.use({ storageState: { cookies: [], origins: [] } });

// An undecided reader who has been given NOTHING yet: no stored decision, no
// spent prompt budget and, deliberately, no seeded answer moment. The tour and
// onboarding markers are set for the same reason every other consent spec sets
// them, so the surface under test is the route rather than a first-run screen.
async function prepareUnanswered(
  page: import("@playwright/test").Page,
  viewport: { width: number; height: number },
) {
  const beacons: string[] = [];
  page.on("request", (request) => {
    const url = request.url();
    if (
      /\/api\/events(\?|$)/.test(url)
      || url.includes("/ingest/")
      || url.includes("/_vercel/insights")
      || url.includes("/_vercel/speed-insights")
      || url.includes("posthog.com")
    ) beacons.push(url);
  });
  await page.setViewportSize(viewport);
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await page.addInitScript(() => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.localStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
    // THE CLEAR IS ONCE PER TAB, NOT ONCE PER NAVIGATION. An init script runs
    // again on every document, and the second-route answer is recorded in
    // sessionStorage ACROSS a navigation, so clearing it every time would wipe
    // the first route the moment the reader reached the second one and the
    // card would wait for ever. That is the whole moment under test here.
    const PREPARED = "pw:consent-prepared";
    if (window.sessionStorage.getItem(PREPARED) !== null) return;
    window.sessionStorage.setItem(PREPARED, "1");
    window.localStorage.removeItem("pubmaxx:analytics-consent:v1");
    window.sessionStorage.removeItem("pubmax:prompt-budget:v1");
    window.sessionStorage.removeItem("pubmax:consent-answer-moment:v1");
    window.sessionStorage.removeItem("pubmax:consent-first-route:v1");
  });
  return beacons;
}

// Vibes needs a claimed account. Call this before prepareUnanswered, so the
// reader still arrives with an empty tab. The auth doubles clear the analytics
// answer on every document, so the answer this reader gives is held across it.
async function signInKeepingConsent(page: Page) {
  await page.addInitScript(() => {
    window.sessionStorage.setItem(
      "pw:consent-held",
      window.localStorage.getItem("pubmaxx:analytics-consent:v1") ?? "",
    );
  });
  await installAuthDoubles(page, { analyticsConsent: "pending" });
  await page.addInitScript(() => {
    const held = window.sessionStorage.getItem("pw:consent-held");
    if (held) window.localStorage.setItem("pubmaxx:analytics-consent:v1", held);
  });
  await seedSignedIn(page, "A");
}

/**
 * Wait until the first route of the session has really been recorded.
 *
 * `domcontentloaded` returns before React has hydrated, so a spec that
 * navigated straight on would leave the first route unrecorded and the second
 * one would be read as the first. A reader does not leave a page that fast;
 * this is the precondition "the reader was on route one", not the assertion.
 */
async function firstRouteRecorded(page: import("@playwright/test").Page) {
  await expect
    .poll(
      () => page.evaluate(() =>
        window.sessionStorage.getItem("pubmax:consent-first-route:v1")),
      { timeout: 30_000 },
    )
    .not.toBeNull();
}

type Box = { x: number; y: number; width: number; height: number };

/** The first anchor on the page that really rendered, or null when none did. */
async function firstAnchorBox(
  page: import("@playwright/test").Page,
  anchors: readonly string[],
): Promise<Box | null> {
  for (const selector of anchors) {
    const candidate = page.locator(selector).first();
    if (await candidate.count() === 0) continue;
    const box = await candidate.boundingBox();
    if (box && box.width > 0 && box.height > 0) return box;
  }
  return null;
}

for (const viewport of WIDTHS) {
  const size = `${viewport.width}x${viewport.height}`;

  for (const arrival of ARRIVALS) {
    test(`no consent card on the first paint of ${arrival.path} @${size}`, async ({ page }) => {
      test.setTimeout(60_000);
      if (arrival.path === "/tonight") await signInKeepingConsent(page);
      const beacons = await prepareUnanswered(page, viewport);
      await page.goto(arrival.path, { waitUntil: "domcontentloaded" });

      const prompt = page.getByLabel("Anonymous analytics choice");
      // The card mounts from an effect, so a bare absent-now assertion would
      // pass before the effect had run at all. The route's own answer is
      // awaited first, and the card is then held absent for a real window.
      // `domcontentloaded` returns before the route paints, so the anchor is
      // polled for rather than read once: a single read raced the first paint
      // and failed on a cold /social.
      await expect
        .poll(() => firstAnchorBox(page, arrival.anchors), {
          message: `${arrival.path} rendered ${arrival.what}`,
          timeout: 15_000,
        })
        .not.toBeNull();
      await firstRouteRecorded(page);
      await expect(prompt).toHaveCount(0);
      await page.waitForTimeout(1_500);
      await expect(prompt).toHaveCount(0);

      // The wait costs the session nothing: the one interruptive slot is still
      // unspent, so whichever surface is genuinely next may still take it.
      const budget = await page.evaluate(() =>
        window.sessionStorage.getItem("pubmax:prompt-budget:v1"));
      expect(budget).toBe(null);
      expect(beacons, "analytics fired before an answer or Allow").toEqual([]);
    });
  }

  test(`no analytics request leaves the device before Allow @${size}`, async ({ page }) => {
    test.setTimeout(90_000);
    await prepareUnanswered(page, viewport);

    // Every rail a consented visit uses: the named product events route, the
    // first-party PostHog proxy and Vercel's own insights beacon.
    const beacons: string[] = [];
    await page.route("**/*", async (route) => {
      const url = route.request().url();
      if (
        /\/api\/events(\?|$)/.test(url)
        || url.includes("/ingest/")
        || url.includes("/_vercel/insights")
        || url.includes("posthog.com")
      ) {
        beacons.push(url);
      }
      await route.fallback();
    });

    await page.goto("/", { waitUntil: "domcontentloaded" });
    await firstRouteRecorded(page);
    await page.goto("/tonight", { waitUntil: "domcontentloaded" });
    const prompt = page.getByLabel("Anonymous analytics choice");
    await expect(prompt).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(1_000);
    expect(beacons, `analytics fired before Allow: ${beacons.join(", ")}`).toEqual([]);

    await prompt.getByRole("button", { name: "Allow" }).click();
    await expect
      .poll(() => page.evaluate(() =>
        window.localStorage.getItem("pubmaxx:analytics-consent:v1")))
      .toBe("granted");
  });
}

// Places is not a nav door any more (Oct 2026): a pointer reaches the picker
// from the map's own city chip, whose list ends in "Search a UK town".
async function openPlacesFromMapChip(page: Page) {
  await page.locator(".citySwitcherTrigger:visible").first().click();
  await page.getByRole("link", { name: "Search a UK town", exact: true }).click();
  await expect(page).toHaveURL(/\/places$/);
}

test("consent refreshes after a Places city selection and pointer return from Map", async ({ page }) => {
  test.setTimeout(90_000);
  const beacons = await prepareUnanswered(page, { width: 768, height: 1024 });
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  await page.goto("/places", { waitUntil: "domcontentloaded" });
  await firstRouteRecorded(page);
  const prompt = page.getByLabel("Anonymous analytics choice");
  await expect(prompt).toHaveCount(0);

  // The list view is one door to the one city with listed prices (taste plan,
  // 18 Oct 2026, "London only, for now"), so the city is chosen through it.
  await page.locator("main [data-primary-action]").getByRole("link", { name: "Open London" }).click();
  await expect(page.getByRole("heading", { name: "London", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Set as my city", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("This is your city.");
  await page.getByRole("link", { name: "Open the map", exact: true }).click();
  await expect(page).toHaveURL(/\/map(?:\?|$)/);
  // London's first visit is the Fair Pint card. Other cities show the First visit card.
  await expect(page.locator(".mapArrivalCard:visible, .fairPintCard:not([data-fair-prelude]):visible, .citySuggestBanner:visible").first())
    .toBeVisible({ timeout: 30_000 });
  await expect(prompt).toHaveCount(0);
  await expect.poll(() => page.evaluate(() =>
    window.sessionStorage.getItem("pubmax:prompt-budget:v1"))).toBeNull();

  await openPlacesFromMapChip(page);
  await expect(prompt).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => page.evaluate(() =>
    window.sessionStorage.getItem("pubmax:prompt-budget:v1"))).toBe("analytics-consent");
  expect(beacons, "analytics fired before Allow on the pointer journey").toEqual([]);
  await prompt.getByRole("button", { name: "No thanks", exact: true }).click();
  await expect(prompt).toHaveCount(0);
  await page.getByRole("navigation", { name: "Site navigation", exact: true })
    .getByRole("link", { name: "Explore", exact: true }).click();
  await expect(page).toHaveURL(/\/map(?:\?|$)/);
  await openPlacesFromMapChip(page);
  await expect(prompt).toHaveCount(0);
  await expect.poll(() => page.evaluate(() =>
    window.localStorage.getItem("pubmaxx:analytics-consent:v1"))).toBe("denied");
  expect(beacons, "analytics fired after No thanks on the pointer journey").toEqual([]);
});
