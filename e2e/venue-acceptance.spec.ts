import { expect, test, type Page } from "@playwright/test";
import { pinLondonEvening } from "./helpers/planFirstPint";
import { openVenueSecondaryActions } from "./helpers/venueActions";

import { proofShotPath } from "./helpers/proofShot";

const VENUE_ID = "venue-xjf3n0";
const VENUE_NAME = "Arnos Arms";
const INTENT_KEY = "pubmax:planning-intent:v1";
const CONSENT_KEY = "pubmaxx:analytics-consent:v1";

async function captureAnalytics(page: Page): Promise<unknown[]> {
  const payloads: unknown[] = [];
  await page.route("**/api/events", async (route) => {
    const raw = route.request().postData();
    if (raw) payloads.push(JSON.parse(raw));
    await route.fulfill({ status: 204, headers: { "cache-control": "no-store" } });
  });
  return payloads;
}

test.setTimeout(90_000);

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => {
    localStorage.setItem("pubmax-tour-v1-done", "1");
    localStorage.setItem("pubmax_onboarding_dismissed", "1");
    sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
  });
});

const phoneTest = test.extend({ hasTouch: true, isMobile: true });

phoneTest("390px Add to crawl opens the manual builder with the selected pub first", async ({ page }, testInfo) => {
  await pinLondonEvening(page);
  await page.goto(`/map?sel=${VENUE_ID}`);
  const portal = page.locator('.mobileSheetPortal[data-sheet-kind="venue"]');
  const accept = portal
    .locator(".venueActionCard")
    .getByRole("button", { name: `Add to crawl: ${VENUE_NAME}` });
  await expect(accept).toBeVisible({ timeout: 30_000 });
  await expect(portal.getByRole("button", { name: `Add to crawl: ${VENUE_NAME}` })).toHaveCount(1);

  await expect(async () => {
    await accept.tap();
    await expect(page).toHaveURL(/\/plan(?:\?|$)/, { timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
  const intent = await page.evaluate((key) => {
    const raw = sessionStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  }, INTENT_KEY);
  expect(intent).toMatchObject({
    source: "map-search",
    acceptedVenueId: VENUE_ID,
  });
  await expect(page.getByRole("heading", { name: "Make your own crawl" })).toBeVisible();
  const stopNames = page.getByRole("list", { name: "Stops, in walking order" }).getByRole("link");
  await expect(stopNames).toHaveText([VENUE_NAME]);
  await page.evaluate(() => {
    localStorage.setItem("pubmax-theme", "light");
    document.documentElement.dataset.theme = "light";
  });
  await page.screenshot({ path: proofShotPath(testInfo, "artifacts/proof/venue-acceptance/accepted-plan-390-light.png") });
  await page.evaluate(() => {
    localStorage.setItem("pubmax-theme", "dark");
    document.documentElement.dataset.theme = "dark";
  });
  await page.screenshot({ path: proofShotPath(testInfo, "artifacts/proof/venue-acceptance/accepted-plan-390-dark.png") });

  const secondPub = "Ten Bells";
  await page.getByRole("searchbox", { name: "Find a pub" }).fill(secondPub);
  await page.getByRole("button", { name: `Add ${secondPub}`, exact: true }).tap();
  await expect(stopNames).toHaveText([VENUE_NAME, secondPub]);
  await page.getByLabel("Name the crawl").fill("Crawl from Arnos Arms");
  await page.getByLabel("Your name").fill("Crawl host");
  await page.reload();
  await expect(stopNames).toHaveText([VENUE_NAME, secondPub]);
  const planUrl = new URL(page.url());
  await page.getByRole("button", { name: "Save crawl", exact: true }).tap();
  await expect(page).toHaveURL((url) => url.pathname === "/login"
    && url.searchParams.get("from") === `${planUrl.pathname}${planUrl.search}`);
});

/**
 * The logging primary and secondary plan door must both fit at narrow widths
 * and large text. Android's system font scale is emulated with the root size.
 */
for (const width of [320, 390] as const) {
  for (const textScale of [1, 1.5, 2] as const) {
    test(`Venue actions fit ${width}px at ${textScale}x text`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 844 });
      await page.goto(`/map?sel=${VENUE_ID}`);
      const portal = page.locator('.mobileSheetPortal[data-sheet-kind="venue"]');
      const toolbar = await openVenueSecondaryActions(portal);
      await expect(toolbar).toBeVisible({ timeout: 30_000 });
      // Hydration rewrites the root's style attribute, so the scale is set once
      // the sheet is up, as e2e/mobile-large-text.spec.ts does, then read back.
      await expect(async () => {
        const rootFontPx = await page.evaluate(async (scale) => {
          const root = document.documentElement;
          root.setAttribute("data-text-scale", scale === 1 ? "default" : "large");
          root.style.fontSize = `${scale * 100}%`;
          await new Promise<void>((resolve) => {
            requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
          });
          return Number.parseFloat(getComputedStyle(root).fontSize);
        }, textScale);
        expect(rootFontPx).toBeCloseTo(16 * textScale);
      }).toPass({ timeout: 10_000 });
      const share = portal.getByRole("button", { name: `Share ${VENUE_NAME}` });
      await expect(share).toBeVisible();
      await expect(toolbar.getByRole("button")).toHaveText(["Log a price", "Ask for a table", "Summon mates"]);
      await expect(portal.locator(".venueActionCard [data-log-door]")).toBeVisible();

      const door = portal
        .locator(".venueActionCard")
        .getByRole("button", { name: `Add to crawl: ${VENUE_NAME}` });
      await expect(door).toHaveText("Add to crawl");
      await page.evaluate(() => document.fonts.ready);

      const geometry = await page.evaluate(() => {
        const box = (element: Element | Range) => {
          const rect = element.getBoundingClientRect();
          return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: rect.width, height: rect.height };
        };
        const portalRoot = document.querySelector('.mobileSheetPortal[data-sheet-kind="venue"]')!;
        const row = portalRoot.querySelector(".mobileVenuePeekSummary")!;
        const door = portalRoot.querySelector(".venueActionCard [data-plan-door]")!;
        const label = document.createRange();
        label.selectNodeContents(door);
        const bar = portalRoot.querySelector(".venueSheetStickyBar")!;
        const share = bar.querySelector('button[aria-label^="Share"]')!;
        const summon = bar.querySelector("[data-venue-summon]")!;
        const price = row.querySelector(":scope > span")!;
        return {
          price: box(price),
          door: box(door),
          label: box(label),
          labelClipped: door.scrollWidth > door.clientWidth + 1,
          bar: box(bar),
          share: box(share),
          summon: box(summon),
          overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        };
      });

      // The plan label fits inside its button and the toolbar.
      expect(geometry.labelClipped).toBe(false);
      expect(geometry.label.left).toBeGreaterThanOrEqual(geometry.door.left - 0.5);
      expect(geometry.label.right).toBeLessThanOrEqual(geometry.door.right + 0.5);
      expect(geometry.label.top).toBeGreaterThanOrEqual(geometry.door.top - 0.5);
      expect(geometry.label.bottom).toBeLessThanOrEqual(geometry.door.bottom + 0.5);
      expect(geometry.door.right).toBeLessThanOrEqual(geometry.bar.right + 0.5);
      expect(geometry.door.right).toBeLessThanOrEqual(width);
      expect(geometry.door.height).toBeGreaterThanOrEqual(44);
      expect(geometry.price.bottom).toBeLessThanOrEqual(geometry.door.top + 0.5);
      // Share is a thumb target, never the whole width of the card, even when
      // it stands alone on the last line.
      expect(geometry.share.height).toBeGreaterThanOrEqual(44);
      expect(geometry.share.width).toBeGreaterThanOrEqual(44);
      expect(geometry.share.width).toBeLessThan(geometry.bar.width);
      // Summon mates is a thumb target inside the card at every width and text size.
      expect(geometry.summon.height).toBeGreaterThanOrEqual(44);
      expect(geometry.summon.width).toBeGreaterThanOrEqual(44);
      expect(geometry.summon.left).toBeGreaterThanOrEqual(geometry.bar.left - 0.5);
      expect(geometry.summon.right).toBeLessThanOrEqual(geometry.bar.right + 0.5);
      expect(geometry.overflow).toBeLessThanOrEqual(1);

      if (textScale === 1 || textScale === 2) {
        await page.screenshot({
          path: proofShotPath(
            testInfo,
            `artifacts/proof/one-plan-door/stop-1-${width}${textScale === 1 ? "" : "-large-text"}.png`,
          ),
        });
      }
    });
  }
}

test("1440px accepted arrival keeps receipt, focus, and Near provenance", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(([key, venueId]) => {
    const now = Date.now();
    sessionStorage.setItem(key, JSON.stringify({
      version: 1,
      source: "near",
      cityId: "london",
      acceptedVenueId: venueId,
      acceptedArea: { kind: "borough", name: "Camden" },
      startsAt: new Date(now + 60 * 60 * 1000).toISOString(),
      displayEvidence: {
        kind: "price",
        observedAt: new Date(now - 60 * 60 * 1000).toISOString(),
      },
      acceptedAt: new Date(now).toISOString(),
      expiresAt: new Date(now + 2 * 60 * 60 * 1000).toISOString(),
    }));
  }, [INTENT_KEY, VENUE_ID] as const);

  await page.goto(`/map?sel=${VENUE_ID}&accept=1&src=near`);
  await expect(page.getByText("Kept for tonight. Add it to your crawl when you are ready.")).toBeVisible({
    timeout: 30_000,
  });
  const accept = page.getByRole("button", { name: `Add to crawl: ${VENUE_NAME}` });
  await expect(accept).toBeVisible();
  await accept.focus();
  await expect(accept).toBeFocused();
  expect(await accept.evaluate((button) => getComputedStyle(button).outlineStyle)).not.toBe("none");

  await accept.click();
  await expect(page).toHaveURL(/\/plan$/);
  const intent = await page.evaluate((key) => {
    const raw = sessionStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  }, INTENT_KEY);
  expect(intent).toMatchObject({
    source: "near",
    acceptedArea: { kind: "borough", name: "Camden" },
    displayEvidence: { kind: "price", observedAt: expect.any(String) },
  });
});

test("storage denial stays on Venue and emits no acceptance events", async ({ page }) => {
  await page.addInitScript(([intentKey, consentKey]) => {
    localStorage.setItem(consentKey, "granted");
    const nativeSetItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function setItem(key: string, value: string) {
      if (this === sessionStorage && key === intentKey) {
        throw new DOMException("Quota exceeded", "QuotaExceededError");
      }
      return nativeSetItem.call(this, key, value);
    };
  }, [INTENT_KEY, CONSENT_KEY] as const);
  const payloads = await captureAnalytics(page);

  await page.goto(`/map?sel=${VENUE_ID}`);
  const portal = page.locator('.mobileSheetPortal[data-sheet-kind="venue"]');
  await portal.getByRole("button", { name: `Add to crawl: ${VENUE_NAME}` }).click();

  await expect(page).toHaveURL(new RegExp(`/map\\?sel=${VENUE_ID}$`));
  await expect(portal.getByRole("alert")).toHaveText(
    "Couldn’t keep this pub on this device. Try again.",
  );
  // Visible error is action completion. Storage failed before trackEvent, so
  // no analytics request can be queued after this state.
  const acceptanceNames = payloads.flatMap((payload) => (
    payload && typeof payload === "object" && typeof (payload as { name?: unknown }).name === "string"
      ? [(payload as { name: string }).name]
      : []
  )).filter((name) => name === "venue_accepted" || name === "planning_handoff_opened");
  expect(acceptanceNames).toEqual([]);
});
