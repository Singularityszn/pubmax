import { expect, test, type Page } from "@playwright/test";

import { DEFAULT_PAL_DRAFT } from "../lib/pubPal";
import { ACCOUNTS, installAuthDoubles, seedSignedIn } from "./helpers/authDoubles";
import { tapMapLogPrice } from "./helpers/mobileMapShell";
import { installDeterministicMapBasemap } from "./helpers/mapNetworkFixtures";

import {
  LANDING_FIRST_RUN_HREF,
  LANDING_PRIMARY_HREF,
  LANDING_PRIMARY_NAME,
  LANDING_NEAR_NAME,
  LANDING_NEAR_HREF,
  NEAR_FIRST_RUN_CHIP_NAME,
  LANDING_MAP_HREF,
  LANDING_MAP_NAME,
} from "./helpers/landingHero";

// The live desktop browser reserves a scrollbar gutter, including at phone
// viewport widths. Playwright hides it by default and misses that layout.
test.use({
  launchOptions: async ({ browserName, launchOptions }, provide) => {
    if (browserName !== "chromium" || launchOptions.ignoreDefaultArgs === true) {
      await provide(launchOptions);
      return;
    }
    const ignored = Array.isArray(launchOptions.ignoreDefaultArgs) ? launchOptions.ignoreDefaultArgs : [];
    await provide({ ...launchOptions, ignoreDefaultArgs: [...new Set([...ignored, "--hide-scrollbars"])] });
  },
});

// Permanent one-action hierarchy (captain 2026-09-03, issue #1354; 2026-09-04,
// issue #1357; rebuilt 2026-09-07). No build flag changes this contract: the
// hero has one primary and two quiet links. The phone keeps the desktop order.

async function openLanding(page: Page, viewport: { width: number; height: number }) {
  await page.setViewportSize(viewport);
  await page.addInitScript(() => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
  });
  const response = await page.goto("/?home=1");
  expect(response?.status()).toBe(200);
  if (viewport.width >= 768) {
    await expect(page.locator("#dp-hero-title")).toBeVisible();
  } else {
    await expect(
      page.getByRole("heading", {
        name: "Find your next pub",
        exact: true,
      }),
    ).toBeVisible();
  }
}

// The landing bar is the first navigation most strangers read, so it speaks the
// app's own vocabulary and leads with the loop. Social is a main tab, so the
// bar carries it once, and the footer keeps its own link.
test("landing nav speaks the app's vocabulary and the footer keeps Social", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-12-01T20:00:00Z"));
  await openLanding(page, { width: 1440, height: 900 });

  const nav = page.locator(".dpNavPill");
  await expect(nav.getByRole("link", { name: "Explore", exact: true })).toHaveAttribute("href", "/map");
  await expect(nav.getByRole("link", { name: "Tonight", exact: true })).toHaveAttribute("href", "/tonight");
  await expect(nav.locator('a[href^="/social"]')).toHaveCount(1);
  await expect(nav.locator('a[href^="/moment"]')).toHaveCount(0);

  const footerSocial = page
    .locator(".lpFooterCol")
    .getByRole("link", { name: "Social", exact: true });
  await expect(footerSocial).toHaveCount(1);
});

for (const signedIn of [false, true]) {
  test(`Plan entry works ${signedIn ? "signed in" : "signed out"}`, async ({ page }) => {
    await installAuthDoubles(page);
    if (signedIn) await seedSignedIn(page, "A");
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/?home=1");

    const planCta = page.locator(".dpCtas a.dpCtaSecondary");
    const destination = "/plan";
    await expect(planCta).toHaveAttribute("href", destination);
    await planCta.click();
    await expect(page).toHaveURL(new URL(destination, page.url()).href);
  });
}

test.describe("landing hierarchy", () => {
  for (const theme of ["light", "dark"] as const) {
    test(`paints only one main action at 390px in ${theme}`, async ({ page }) => {
      await page.addInitScript((choice) => window.localStorage.setItem("pubmax-theme", choice), theme);
      await openLanding(page, { width: 390, height: 900 });
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);

      const filledActions = await page.locator("main").evaluate((main) =>
        [...main.querySelectorAll("a, button")].filter((control) => {
          const style = getComputedStyle(control);
          return control.getClientRects().length > 0
            && style.visibility === "visible"
            && ((style.backgroundColor !== "rgba(0, 0, 0, 0)" && style.backgroundColor !== "transparent")
              || style.backgroundImage !== "none");
        }).map((control) => control.textContent?.trim()),
      );
      expect(filledActions).toEqual([expect.stringMatching(LANDING_PRIMARY_NAME)]);
    });

    for (const width of [768, 1440]) {
      test(`desktop pour hero renders cleanly at ${width}px in ${theme}`, async ({ page }) => {
        await page.addInitScript((choice) => window.localStorage.setItem("pubmax-theme", choice), theme);
        await openLanding(page, { width, height: 900 });
        await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
        await expect(page.locator(".dpHero")).toBeVisible();
        await expect(page.locator(".dpDrinkTab")).toHaveCount(5);
        await expect(page.locator(".dpCtaPrimary")).toBeVisible();
      });
    }
  }

  test("leads with Pal and keeps public price links in the quiet row on mobile", async ({ page }) => {
    await openLanding(page, { width: 390, height: 844 });

    const hero = page.locator(".lpHero");
    await expect(hero).toBeVisible();

    const primaries = hero.locator("[data-primary-action] a");
    await expect(primaries).toHaveCount(1);
    await expect(primaries.first()).toHaveAttribute("href", LANDING_PRIMARY_HREF);
    await expect(primaries.first()).toHaveText(LANDING_PRIMARY_NAME);

    // One quiet row links to the map and nearby prices.
    const secondary = hero.locator(".screenSecondary a");
    await expect(secondary).toHaveCount(2);
    await expect(secondary.first()).toHaveAttribute("href", LANDING_MAP_HREF);
    await expect(secondary.first()).toHaveText(LANDING_MAP_NAME);
    await expect(secondary.nth(1)).toHaveAttribute("href", LANDING_NEAR_HREF);
    await expect(secondary.nth(1)).toHaveText(LANDING_NEAR_NAME);

    // Nothing else on the mobile page is a filled button.
    await expect(page.locator("main [data-primary-action]")).toHaveCount(1);
    await expect(page.locator(".lpButtonPrimary, .lpButtonQuiet")).toHaveCount(0);

    const mapLink = page
      .getByRole("navigation", { name: "Footer", exact: true })
      .getByRole("link", { name: "The map", exact: true });
    await expect(mapLink).toHaveAttribute("href", "/map");
  });

  // Owner decision 16 Oct 2026: the primary answers in ONE tap for everyone. A
  // first-time visitor (no seen mark) lands on /near, not on a five-step
  // setup; refusing location still answers from a patch with the area chips
  // to hand, and the setup is offered there as a chip, never as a gate.
  test("a first-time visitor's one tap answers on /near, even with location refused, at 390", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => {
      window.localStorage.removeItem("pubmax-tour-v1-done");
      window.localStorage.removeItem("pubmax-tour-v2-done");
      window.localStorage.removeItem("pubmax:nightPatch:v1");
      window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
      Object.defineProperty(navigator, "geolocation", {
        configurable: true,
        value: {
          getCurrentPosition: (_ok: PositionCallback, fail: PositionErrorCallback) =>
            fail({ code: 1, PERMISSION_DENIED: 1 } as GeolocationPositionError),
        },
      });
    });
    await page.goto("/?home=1");

    const near = page.locator(".lpHero .screenSecondary").getByRole("link", { name: LANDING_NEAR_NAME });
    await expect(near).toHaveAttribute("href", LANDING_NEAR_HREF);
    await near.click();

    await expect(page).toHaveURL(/\/near\?locate=1/);
    await expect(page.getByRole("heading", { name: "London is ready." })).toHaveCount(0);
    await expect(page.getByText("Location's off, so here's central London. Not your patch?")).toBeVisible({ timeout: 20_000 });
    await expect(page.locator(".nmnCard").first()).toBeVisible();

    const chip = page.getByRole("link", { name: NEAR_FIRST_RUN_CHIP_NAME, exact: true });
    await expect(chip).toHaveAttribute("href", LANDING_FIRST_RUN_HREF);
  });

  // The comparison and its price evidence follow a deliberate location request.
  test("shows a nearby saving after the visitor asks for nearby pints", async ({ page, context }) => {
    await context.grantPermissions(["geolocation"]);
    await context.setGeolocation({ latitude: 51.5136, longitude: -0.134 });
    await openLanding(page, { width: 390, height: 844 });
    await page.getByRole("link", { name: LANDING_NEAR_NAME }).click();

    const saving = /^.+ is £\d+\.\d{2} a pint less than .+, the nearest pub with a listed price \(£\d+\.\d{2}, (right here|\d+\.\d km)\)\.$/;
    await expect(page.getByTestId("near-saving-line")).toHaveText(saving, { timeout: 20_000 });
    await expect(page.getByTestId("near-saving-source")).toHaveCount(0);

    await page.goBack();
    await expect(page.getByTestId("landing-saving-line")).toHaveText(saving);
    await expect(page.getByTestId("landing-saving-source")).toHaveCount(0);
  });

  test("shows a sourced pub card and keeps the map door separate", async ({ page }) => {
    await openLanding(page, { width: 390, height: 844 });
    const card = page.locator(".lpHero .lpPubCard");
    await expect(card).toBeVisible();
    await expect(card.locator(".lpPubName a")).toHaveAttribute("href", /\/map\?sel=/);
    await expect(card.locator(".priceBadge").first()).toContainText(/£\d+\.\d\d/);
    await expect(card.locator(".lpPubSource")).toHaveCount(0);
    await expect(card.locator(".lpStanding")).toHaveCount(0);
    await expect(card.getByText("Earlier prices", { exact: true })).toHaveCount(0);

    const mapLink = page.locator(".lpHero .screenSecondary a").first();
    await expect(mapLink).toHaveText(LANDING_MAP_NAME);
    await expect(mapLink).toHaveAttribute("href", LANDING_MAP_HREF);

    // No location control inside the card (the primary is the near-you door),
    // and exactly ONE door on the page carries the geolocation ask.
    await expect(card.getByRole("button", { name: "Near me" })).toHaveCount(0);
    await expect(page.locator("a[href*='locate=1']")).toHaveCount(1);
  });

  test("the map opens a pub picker before a blank price form", async ({ page }) => {
    test.slow();
    await page.emulateMedia({ reducedMotion: "reduce" });
    await installDeterministicMapBasemap(page);
    await openLanding(page, { width: 390, height: 844 });
    const mapLink = page.locator(".lpHero .screenSecondary a").first();
    await expect(mapLink).toHaveText(LANDING_MAP_NAME);
    await expect(async () => {
      if (await mapLink.isVisible()) await mapLink.click();
      await expect(page).toHaveURL(/\/map$/, { timeout: 2_000 });
    }).toPass({ timeout: 30_000 });
    await tapMapLogPrice(page);
    const picker = page.locator(".logIntentFallback:visible");
    await expect(picker).toBeVisible({ timeout: 45_000 });
    await expect(picker.getByRole("button", { name: "Search pubs", exact: true })).toBeVisible();
    await expect(picker.getByRole("button", { name: "Near me", exact: true })).toBeVisible();
    await expect(page.locator(".spillPriceStep .priceStepper input")).toHaveCount(0);
    const pub = picker.locator(".logIntentNearbyBtn").first();
    const venueSheet = page.locator('.mobileSheetPortal[data-sheet-kind="venue"]');
    const pricesTab = venueSheet.getByRole("tab", { name: "Prices", exact: true });
    const logPrice = venueSheet.locator("#venuePanel-pints").getByRole("button", { name: /^Log what you paid at / });
    const priceInput = page.locator(".spillPriceStep .priceStepper input");
    await expect(async () => {
      if (await pub.isVisible()) await pub.click();
      await expect(pricesTab).toBeVisible();
    }).toPass({ timeout: 30_000 });
    await expect(async () => {
      await pricesTab.click();
      await expect(logPrice).toBeVisible();
    }).toPass({ timeout: 30_000 });
    await expect(async () => {
      if (await logPrice.isVisible()) await logPrice.click();
      await expect(priceInput).toBeVisible();
    }).toPass({ timeout: 30_000 });
    await expect(priceInput).toHaveValue("");
    await expect(priceInput).toBeEditable();
  });

  test("the sourced pub opens its venue sheet without a price form", async ({ page }) => {
    test.slow();
    await openLanding(page, { width: 390, height: 844 });
    const link = page.locator(".lpHero .lpPubName a");
    const name = (await link.innerText()).trim();
    const href = await link.getAttribute("href");
    expect(href).toMatch(/^\/map\?sel=[^&]+$/);
    await link.click();
    await expect(page).toHaveURL(new URL(href!, page.url()).href);
    await expect(page.getByRole("heading", { name, exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(page.locator(".spillPriceStep .priceStepper input")).toHaveCount(0);
  });

  // Both viewports, because a mobile-only check cannot see a hero that shrinks
  // on a wide layout and a desktop-only check cannot see the fold on a phone.
  // 320x568 is the shortest phone: there the fixed tab bar, not the
  // viewport's edge, is what the primary has to clear.
  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 390, height: 844 },
    { width: 320, height: 568 },
  ] as const) {
    test(`hero primary sits above the fold at ${viewport.width}`, async ({ page }) => {
      await openLanding(page, viewport);
      await page.evaluate(() => window.scrollTo(0, 0));

      if (viewport.width >= 768) {
        const primary = page.locator(".dpCtaPrimary");
        await expect(primary).toHaveCount(1);
        const box = await primary.boundingBox();
        expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
        expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(viewport.height + 1);
        return;
      }

      const primary = page.locator(".lpHero [data-primary-action] a");
      await expect(primary).toHaveCount(1);
      const box = await primary.boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
      expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(viewport.height + 1);

      // On a phone the fixed chrome owns part of that first screen: the primary
      // ends above the tab bar, and a tap on its centre lands on it rather than
      // on a tab. No floating create action stands on it (captain, 1 Nov 2026).
      if (viewport.width <= 640) {
        const primaryNav = page.getByRole("navigation", { name: "Primary", exact: true });
        await expect(primaryNav).toHaveCount(1);
        await expect(primaryNav).toBeVisible();
        const tabBar = await primaryNav.boundingBox();
        expect(tabBar).not.toBeNull();
        expect(box!.y + box!.height).toBeLessThanOrEqual(tabBar!.y);
        await expect(page.getByTestId("create-fab")).toHaveCount(0);
        const hitsPrimary = await primary.evaluate((anchor) => {
          const rect = anchor.getBoundingClientRect();
          const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
          return hit !== null && anchor.contains(hit);
        });
        expect(hitsPrimary).toBe(true);
      }

      // Every door on the quiet row carries the tap floor, not just the first.
      const quietDoors = page.locator(".lpHero .screenSecondary a");
      const doorCount = await quietDoors.count();
      expect(doorCount).toBeGreaterThan(0);
      for (let index = 0; index < doorCount; index += 1) {
        const door = await quietDoors.nth(index).boundingBox();
        expect(door?.height ?? 0).toBeGreaterThanOrEqual(44);
        expect(door?.width ?? 0).toBeGreaterThanOrEqual(44);
      }
    });
  }

  test("reads heading, primary, quiet row and pub card at 390px", async ({ page }) => {
    await openLanding(page, { width: 390, height: 844 });
    await expect(page.locator(".lpHero .screenLede")).toHaveCount(0);
    const tops = await page.evaluate(() =>
      ["#hero-title", ".lpHero [data-primary-action]", ".lpHero .screenSecondary", ".lpHero .lpPubCard"].map(
        (selector) => document.querySelector(selector)?.getBoundingClientRect().top ?? Number.NaN,
      ),
    );
    for (const top of tops) expect(Number.isFinite(top)).toBe(true);
    expect([...tops].sort((a, b) => a - b)).toEqual(tops);
    // Nothing spills sideways at the narrowest common width.
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
});

async function prepareClearanceLanding(page: Page, theme: "light" | "dark", withPal: boolean) {
  const now = "2026-10-26T12:00:00.000Z";
  const pal = {
    ...DEFAULT_PAL_DRAFT,
    id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    ownerId: ACCOUNTS.A.id,
    name: "Ripley",
    muted: false,
    hidden: false,
    proposalPreferences: {},
    masteryPoints: 0,
    createdAt: now,
    updatedAt: now,
  };
  if (withPal) {
    await installAuthDoubles(page);
    await page.route("**/api/pub-pal", (route) => route.fulfill({ json: { pal } }));
    await page.route("**/api/pub-pal/memories", (route) => route.fulfill({ json: { memories: [] } }));
  }
  await page.addInitScript(({ theme, withPal, pal }) => {
    localStorage.setItem("pubmaxx:analytics-consent:v1", "denied");
    localStorage.setItem("pubmax-tour-v1-done", "1");
    sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
    localStorage.setItem("pubmax-theme", theme);
    localStorage.setItem("pubmax:e2e-defer-shell:v1", "now");
    if (withPal) {
      localStorage.setItem("pubmax_account_owner", pal.ownerId);
      localStorage.setItem("pubmax_pub_pal_v1", JSON.stringify(pal));
    } else {
      localStorage.removeItem("pubmax_pub_pal_v1");
    }
  }, { theme, withPal, pal });
  if (withPal) await seedSignedIn(page, "A");
}

async function expectLandingPrimaryClear(page: Page, viewport: { width: number; height: number }) {
  const primary = page.locator(".lpHero [data-primary-action]").getByRole("link", { name: LANDING_PRIMARY_NAME });
  if (page.context().browser()?.browserType().name() === "chromium") {
    await expect.poll(() => page.evaluate(() => window.innerWidth - document.documentElement.clientWidth)).toBeGreaterThan(0);
  }
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  const primaryBox = (await primary.boundingBox())!;
  expect(primaryBox.height).toBeGreaterThanOrEqual(44);
  expect(primaryBox.y).toBeGreaterThanOrEqual(0);
  expect(primaryBox.y + primaryBox.height).toBeLessThanOrEqual(viewport.height);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);

  for (const floating of await page.locator(".palSummon").all()) {
    if (!await floating.isVisible()) continue;
    const box = (await floating.boundingBox())!;
    const overlaps = primaryBox.x < box.x + box.width
      && primaryBox.x + primaryBox.width > box.x
      && primaryBox.y < box.y + box.height
      && primaryBox.y + primaryBox.height > box.y;
    expect(overlaps, `Primary action overlaps ${await floating.getAttribute("class")}`).toBe(false);
  }

  const hitOwnership = await primary.evaluate((link) => {
    const box = link.getBoundingClientRect();
    return [0.1, 0.5, 0.9].flatMap((x) => [0.1, 0.5, 0.9].map((y) =>
      link.contains(document.elementFromPoint(box.x + box.width * x, box.y + box.height * y)),
    ));
  });
  expect(hitOwnership).toEqual(Array<boolean>(9).fill(true));
}

for (const textSize of [16, 32]) {
// The floating Create these actions once had to clear left with the five-tab
// dock (captain, 1 Nov 2026); they still own every point of their own box.
test(`homepage quiet actions remain clickable on a narrow phone with ${textSize}px text`, async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await prepareClearanceLanding(page, "dark", false);
  await page.goto("/?home=1");
  await expect(page.locator(".lpHero [data-primary-action]").getByRole("link", { name: LANDING_PRIMARY_NAME })).toBeVisible();
  await expect(page.getByRole("button", { name: "Create", exact: true })).toHaveCount(0);
  await page.evaluate((size) => { document.documentElement.style.fontSize = `${size}px`; }, textSize);
  await page.evaluate(() => document.fonts.ready);
  if (page.context().browser()?.browserType().name() === "chromium") {
    await expect.poll(() => page.evaluate(() => window.innerWidth - document.documentElement.clientWidth)).toBeGreaterThan(0);
  }

  for (const link of await page.locator(".lpHero .screenSecondary a").all()) {
    await link.scrollIntoViewIfNeeded();
    const hits = await link.evaluate((anchor) => {
      const box = anchor.getBoundingClientRect();
      return [0.1, 0.5, 0.9].flatMap((x) => [0.1, 0.5, 0.9].map((y) =>
        anchor.contains(document.elementFromPoint(box.x + box.width * x, box.y + box.height * y)),
      ));
    });
    expect(hits, await link.innerText()).toEqual(Array<boolean>(9).fill(true));
  }

  await page.locator(".lpHero .screenSecondary").getByRole("link", { name: LANDING_NEAR_NAME, exact: true }).click();
  await expect(page).toHaveURL(/\/near\?locate=1(?:&patch=[^&]+)?$/);
});
}

for (const viewport of [{ width: 320, height: 568 }, { width: 390, height: 844 }]) {
  for (const theme of ["light", "dark"] as const) {
    for (const withPal of [false, true]) {
      test(`homepage action clears floating controls at ${viewport.width}px, ${theme}, ${withPal ? "saved Pal" : "no saved Pal"}`, async ({ page }) => {
        await page.setViewportSize(viewport);
        await prepareClearanceLanding(page, theme, withPal);
        await page.goto("/?home=1");

        const primary = page.locator(".lpHero [data-primary-action]").getByRole("link", { name: LANDING_PRIMARY_NAME });
        const topBar = page.locator(".siteNavBar");
        const palDoor = topBar.getByRole("link", { name: withPal ? "Pub Pal, Ripley" : "Pub Pal", exact: true });
        await expect(primary).toHaveAttribute("href", LANDING_PRIMARY_HREF);
        await expect(page.getByRole("button", { name: "Create", exact: true })).toHaveCount(0);
        await expect(palDoor).toBeVisible();
        await expect(palDoor).toHaveAttribute("href", "/pal");
        await expect(page.locator(".palSummon")).toBeHidden();

        await expectLandingPrimaryClear(page, viewport);
      });
    }
  }
}

test("desktop homepage carries Pub Pal in the top bar and nowhere else", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepareClearanceLanding(page, "dark", true);
  await page.goto("/?home=1");
  const primary = page.locator(".dpCtaPrimary");
  const door = page.locator(".dpTopBar").getByRole("link", { name: "Pub Pal", exact: true });
  await expect(primary).toBeVisible();
  await expect(door).toBeVisible();
  await expect(door).toHaveAttribute("href", "/pal");
  await expect(page.locator(".palSummon")).toHaveCount(0);
});

// This doubles CSS text size in a desktop engine. It does not simulate native
// Dynamic Type, browser zoom, a phone keyboard, or nonzero safe-area insets.
for (const viewport of [{ width: 320, height: 568 }, { width: 390, height: 844 }]) {
  test(`homepage action remains readable and clear after scrolling with doubled text at ${viewport.width}px`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize(viewport);
    await prepareClearanceLanding(page, "dark", true);
    await page.goto("/?home=1");
    await expect(page.locator(".siteNavBar").getByRole("link", { name: "Pub Pal, Ripley", exact: true })).toBeVisible();

    const primary = page.locator(".lpHero [data-primary-action]").getByRole("link", { name: LANDING_PRIMARY_NAME });
    const normalFontSize = await primary.evaluate((link) => parseFloat(getComputedStyle(link).fontSize));
    await page.evaluate(() => {
      const root = document.documentElement;
      root.style.fontSize = `${parseFloat(getComputedStyle(root).fontSize) * 2}px`;
    });
    await page.evaluate(() => document.fonts.ready);
    await expect.poll(() => primary.evaluate((link) => parseFloat(getComputedStyle(link).fontSize)))
      .toBeCloseTo(normalFontSize * 2, 1);

    // Larger text may move the action below the first screen. It must remain
    // reachable and readable when the reader scrolls away and back to it.
    await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }));
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
    await primary.evaluate((link) => link.scrollIntoView({ block: "center", behavior: "instant" }));
    await expect(page.locator(".createFabRoot")).toHaveCount(0);
    await expectLandingPrimaryClear(page, viewport);

    const textFits = await primary.evaluate((link) => {
      const box = link.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(link);
      const lines = [...range.getClientRects()];
      return lines.length > 0 && lines.every((line) =>
        line.left >= box.left - 1 && line.right <= box.right + 1
        && line.top >= box.top - 1 && line.bottom <= box.bottom + 1,
      );
    });
    expect(textFits, "The whole enlarged label stays inside the primary button").toBe(true);
    const palDoor = page.locator(".siteNavBar")
      .getByRole("link", { name: "Pub Pal, Ripley", exact: true });
    await expect(palDoor).toBeVisible();
    await expect(palDoor).toHaveAttribute("href", "/pal");
    await expect(page.getByRole("link", { name: "Summon Ripley, your Pub Pal", exact: true })).toBeHidden();
  });
}
