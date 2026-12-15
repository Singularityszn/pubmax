import { expect, test, type Locator, type Page } from "@playwright/test";
import { openVenueSecondaryActions } from "./helpers/venueActions";

import { SURFACE_NAV_HOME_ICON_SIZE } from "@/components/ui/surface-nav";

import { routeHygieneBadge } from "./helpers/hygieneBadge";
import { coveredControls } from "./helpers/screenRules";
import { openOverviewFold } from "./helpers/overviewFolds";
import { OVERVIEW_FOLDS } from "@/lib/venueOverviewFolds";
import { installVenuePhotoRead } from "./helpers/venuePhotoRead";

function stableVenueIdFromKey(key: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < key.length; i += 1) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `venue-${(hash >>> 0).toString(36)}`;
}

function normaliseVenueKeyPart(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

const ARNOS_ARMS_ID = stableVenueIdFromKey(
  [
    normaliseVenueKeyPart("Arnos Arms"),
    normaliseVenueKeyPart("338 Bowes Road, Arnos Grove, London, N11 1AN"),
    (51.6162).toFixed(5),
    (-0.132117).toFixed(5),
  ].join("|"),
);

const VIEWPORT = { width: 390, height: 844 };

test.use({
  viewport: VIEWPORT,
  deviceScaleFactor: 1,
  hasTouch: true,
  isMobile: true,
});

const TABS: ReadonlyArray<{ label: string; panelId: string }> = [
  { label: "Overview", panelId: "venuePanel-overview" },
  { label: "Prices", panelId: "venuePanel-pints" },
  { label: "Menu", panelId: "venuePanel-menu" },
  { label: "Lore", panelId: "venuePanel-story" },
];

test.setTimeout(60_000);

test.beforeEach(async ({ page }) => {
  await installVenuePhotoRead(page, "populated");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.localStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
  });
});

async function expectTapTarget(locator: Locator, label: string): Promise<void> {
  await expect(locator, `${label} should be visible before measuring`).toBeVisible();
  const box = await locator.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return { width: rect.width, height: rect.height };
  });
  expect(box.width, `${label} width should be at least 44px`).toBeGreaterThanOrEqual(44);
  expect(box.height, `${label} height should be at least 44px`).toBeGreaterThanOrEqual(44);
}

async function expectInViewport(locator: Locator, label: string, page: Page): Promise<void> {
  await expect(locator, `${label} should be visible before measuring`).toBeVisible();
  const box = await locator.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
  });
  const viewport = page.viewportSize();
  expect(viewport, "viewport should be set").not.toBeNull();
  expect(box.x, `${label} should not sit off the left edge`).toBeGreaterThanOrEqual(0);
  expect(box.y, `${label} should not sit above the viewport`).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width, `${label} should not sit off the right edge`).toBeLessThanOrEqual(
    viewport!.width,
  );
  expect(box.y + box.height, `${label} should not sit below the viewport`).toBeLessThanOrEqual(
    viewport!.height,
  );
}

async function expectNoPageHorizontalOverflow(page: Page): Promise<void> {
  await expect
    .poll(async () =>
      page.evaluate(() => {
        const rootOverflow = document.documentElement.scrollWidth - window.innerWidth;
        const bodyOverflow = document.body.scrollWidth - window.innerWidth;
        return Math.max(rootOverflow, bodyOverflow);
      }),
    )
    .toBeLessThanOrEqual(1);
}

async function expectPrimaryActions(page: Page): Promise<void> {
  const portal = page.locator('.mobileSheetPortal[data-sheet-kind="venue"]');
  const toolbar = await openVenueSecondaryActions(portal);
  await expectInViewport(toolbar, "Venue actions", page);

  const actions = await toolbar.locator("button").evaluateAll((buttons) =>
    buttons.map((button) => {
      const rect = button.getBoundingClientRect();
      return {
        name: button.getAttribute("aria-label") ?? button.textContent?.trim() ?? "unnamed action",
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
      };
    }),
  );

  expect(actions.map((action) => action.name)).toEqual([
    "Ask for a table at Arnos Arms",
    "Summon mates to Arnos Arms",
  ]);
  const planDoors = page
    .locator('.mobileSheetPortal[data-sheet-kind="venue"]')
    .getByRole("button", { name: /^Add to plan(?:[:].+)?$|^In plan$|crawl$|^Crawl$|^Remove$/ });
  await expect(planDoors).toHaveCount(1);
  await expect(planDoors).toHaveText("Add to plan");

  for (const action of actions) {
    expect(action.width, `${action.name} width should be at least 44px`).toBeGreaterThanOrEqual(44);
    expect(action.height, `${action.name} height should be at least 44px`).toBeGreaterThanOrEqual(
      44,
    );
    expect(action.x, `${action.name} should not sit off the left edge`).toBeGreaterThanOrEqual(0);
    expect(action.y, `${action.name} should not sit above the viewport`).toBeGreaterThanOrEqual(0);
    expect(action.x + action.width, `${action.name} should not sit off the right edge`).toBeLessThanOrEqual(
      VIEWPORT.width,
    );
    expect(action.y + action.height, `${action.name} should not sit below the viewport`).toBeLessThanOrEqual(
      VIEWPORT.height,
    );
  }
}

test("mobile venue sheet tabs remain tappable and keep primary controls reachable", async ({
  page,
}) => {
  const response = await page.goto(`/map?sel=${ARNOS_ARMS_ID}&mode=build`);
  expect(response?.status()).toBe(200);

  const portal = page.locator('.mobileSheetPortal[data-sheet-kind="venue"]');
  await expect(portal).toBeVisible();
  const sheet = portal.locator(".mobileSharedSheet");
  await expect(sheet).toBeVisible();
  await expect(sheet).toHaveClass(/sheet-half/);
  // The close label names the pub's kind only once the venue read lands.
  await expect(portal.locator(".venueInspector")).toBeVisible({ timeout: 30_000 });

  const closeButton = portal.getByRole("button", { name: "Close pub detail" });
  await expectTapTarget(closeButton, "venue sheet close button");
  // Read the shipped size rather than restate it: this line used to carry a
  // literal 18, and it went red when the shared affordance moved to 19 with
  // nothing about the control having actually broken.
  await expect(closeButton.locator("svg")).toHaveAttribute(
    "width",
    String(SURFACE_NAV_HOME_ICON_SIZE),
  );

  const tablist = portal.getByRole("tablist", { name: "Venue detail sections" });
  await expect(tablist).toBeVisible();
  await expectNoPageHorizontalOverflow(page);

  await expect(tablist.getByRole("tab")).toHaveCount(TABS.length);
  const folds = portal.locator("#venuePanel-overview details.venueOverviewFold");
  await expect(folds).toHaveCount(OVERVIEW_FOLDS.length);
  for (const [index, fold] of OVERVIEW_FOLDS.entries()) {
    const rendered = folds.nth(index);
    await expect(rendered).toHaveAttribute("data-overview-fold", fold.key);
    const summary = rendered.locator(":scope > summary");
    await expect(summary.locator(".venueOverviewFoldLabel")).toHaveText(fold.key === "price" ? "Price details" : fold.label);
    await expect(rendered).not.toHaveAttribute("open", "");
    await expect(rendered.locator(":scope > .venueOverviewFoldBody")).toBeHidden();
    await expectTapTarget(summary, `${fold.label} fold`);
  }
  await openOverviewFold(portal, "price");
  await expect(folds.first().locator(":scope > .venueOverviewFoldBody")).toBeVisible();
  await openVenueSecondaryActions(portal);
  const priceDoor = portal.getByRole("button", { name: "Log what you paid", exact: true });
  await expectTapTarget(priceDoor, "price entry");

  for (const { label, panelId } of TABS) {
    const tab = tablist.getByRole("tab", { name: label, exact: true });
    await expectTapTarget(tab, `${label} tab`);
    await tab.click();

    await expect(tab).toHaveAttribute("aria-selected", "true");
    await expect(portal.locator(`#${panelId}`)).toBeVisible();
    // A tab never moves the sheet: it stays at the snap the reader left it.
    await expect(sheet).toHaveClass(/sheet-half/);
    if (label === "Prices") {
      await expect(portal.locator("#venuePanel-pints")).toContainText("Recent prices");
      await expect.poll(() => coveredControls(tablist.getByRole("tab"), { atRest: true })).toEqual([]);
    }
    if (label !== "Overview") await expectPrimaryActions(page);
    await expectNoPageHorizontalOverflow(page);
  }
  await priceDoor.click();
  await expect(portal.getByTestId("spill-price-step")).toBeVisible();
  await expect(priceDoor).toHaveCount(0);
});

/**
 * The two retired tabs are sections now, and each is still one tap from the
 * sheet: the getting-home fold on the Overview, and Ask inside Lore.
 */
test("the getting-home fold and Ask are one tap from their tabs", async ({ page }) => {
  // The wait below needs the hygiene row, so it may not hang on the live FSA service.
  await routeHygieneBadge(page);
  const response = await page.goto(`/map?sel=${ARNOS_ARMS_ID}&mode=build`);
  expect(response?.status()).toBe(200);

  const portal = page.locator('.mobileSheetPortal[data-sheet-kind="venue"]');
  await expect(portal).toBeVisible();
  const overview = portal.locator("#venuePanel-overview");
  await expect(overview).toBeVisible();

  // The Overview rows that land after their own reads (the area price line
  // and the food hygiene rating) arrive three to five seconds after the sheet
  // opens on a slow runner. Wait for both, so nothing in the Overview is still
  // landing when the tap goes in. The hygiene rating lives in "The pub".
  await openOverviewFold(overview, "price");
  await expect(overview.locator(".venueAreaPriceCompare")).toBeVisible({ timeout: 20_000 });
  await openOverviewFold(overview, "pub");
  await expect(overview.locator(".venueHygiene")).toBeVisible({ timeout: 20_000 });
  // The getting-home fold sits inside "Getting there and home", and keeps its
  // own "Last train" summary there.
  await openOverviewFold(overview, "journey");
  const fold = overview.locator("#venueSection-getting-home");
  const summary = fold.locator(":scope > summary");
  await expect(summary).toHaveText("Last train");
  await expect(fold).not.toHaveAttribute("open", "");
  await summary.scrollIntoViewIfNeeded();
  await expectTapTarget(summary, "Last train fold");
  // The sheet keeps changing height after it opens (the command bar lands in
  // its footer and the sheet re-caps), so the fold can move between the
  // click's hit test and the press, and the tap lands beside it. Wait for the
  // sheet to rest, then retry the tap until the fold opens. The tap is only
  // repeated while the fold is still shut, so a slow toggle is never undone.
  const sheet = portal.locator(".mobileSharedSheet");
  await expect(sheet).toHaveAttribute("data-sheet-motion", "idle");
  await expect(async () => {
    if ((await fold.getAttribute("open")) === null) await summary.click();
    await expect(fold).toHaveAttribute("open", "", { timeout: 1_000 });
  }).toPass({ timeout: 20_000 });
  await expect(fold.getByLabel("Last Pint")).toBeVisible();

  await portal.getByRole("tab", { name: "Lore", exact: true }).click();
  const ask = portal.locator("#venuePanel-story #venueSection-ask");
  await expect(ask).toBeVisible();
  await expect(ask.getByRole("button", { name: /Tell me about this/ })).toBeVisible();
});
