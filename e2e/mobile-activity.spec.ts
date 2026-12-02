import { expect, test, type Locator, type Page } from "@playwright/test";

import { openHeaderThemeControl } from "./helpers/headerThemeControl";
const MOBILE = { width: 390, height: 844 };

// Activity is account-bound (#1348): a device handle alone reads as signed
// out. Seed the same provider-shaped session the Social specs use, and let
// the canonical identity read name the handle.
const E2E_AUTH_STORAGE_KEY = "sb-pubmaxx-e2e-auth-token";
const E2E_AUTH_USER_ID = "00000000-0000-4000-8000-000000000011";
const HANDLE = "mobileqa";

async function seedSignedInHandle(page: Page): Promise<void> {
  await page.addInitScript(({ authStorageKey, userId }) => {
    window.localStorage.setItem(
      authStorageKey,
      JSON.stringify({
        access_token: `pubmaxx-e2e-access-token-${userId}`,
        refresh_token: "pubmaxx-e2e-refresh-token",
        expires_at: Math.floor(Date.now() / 1000) + 86_400,
        expires_in: 86_400,
        token_type: "bearer",
        user: {
          id: userId,
          aud: "authenticated",
          role: "authenticated",
          email: "mobile-activity@example.test",
          app_metadata: {},
          user_metadata: {},
          created_at: "2026-07-29T00:00:00.000Z",
        },
      }),
    );
  }, { authStorageKey: E2E_AUTH_STORAGE_KEY, userId: E2E_AUTH_USER_ID });
  await page.route("**/api/identity/handle/current", async (route) => {
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({ handle: HANDLE }),
    });
  });
}

function pageErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  return errors;
}

async function expectTappable(locator: Locator, label: string): Promise<void> {
  await expect(locator, `${label} should be visible`).toBeVisible();
  const box = await locator.boundingBox();
  expect(box, `${label} should have a layout box`).not.toBeNull();
  if (!box) return;
  expect(box.height, `${label} should meet the 44px tap target`).toBeGreaterThanOrEqual(44);
  expect(box.width, `${label} should meet the 44px tap target`).toBeGreaterThanOrEqual(44);
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => {
    const root = document.documentElement;
    return Math.ceil(root.scrollWidth - root.clientWidth);
  });
  expect(overflow, "page should not horizontally overflow at 390px").toBeLessThanOrEqual(1);
}

test.describe("mobile Activity", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize(MOBILE);
    await seedSignedInHandle(page);
    await page.addInitScript(() => {
      window.localStorage.setItem("pubmax-tour-v1-done", "1");
      window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
      window.localStorage.setItem("pubmax_handle", "mobileqa");
    });
    await page.route("**/api/notifications**", async (route) => {
      if (route.request().method() === "POST") {
        await route.fulfill({ status: 204, body: "" });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ notifications: [] }),
      });
    });
    await page.route("**/api/profiles/mobileqa/quests**", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ quests: [] }),
      });
    });
  });

  test("keeps the empty retention state and nav utilities thumb-safe", async ({ page }) => {
    const errors = pageErrors(page);
    const response = await page.goto("/activity");
    expect(response?.status()).toBe(200);

    await expect(page.getByRole("heading", { name: "Activity", exact: true })).toBeVisible();
    // EmptyState (#1365) prints its title as a line under the Screen's one h1.
    await expect(page.getByText("Nothing's landed yet.", { exact: true })).toBeVisible();
    // The empty state carries no door of its own: the head's quiet "Find your
    // lot" already goes to /social (taste pass, 18 Oct 2026).
    await expectTappable(page.getByRole("link", { name: "Find your lot" }), "Find your lot link");

    const siteNav = page.getByRole("navigation", { name: "Site navigation" });
    await expectTappable(siteNav.getByLabel("Open PUBMAXX landing page"), "mobile site wordmark");
    await expectTappable(siteNav.getByLabel(/^Activity/), "Activity bell");
    await expectTappable(siteNav.getByLabel(/^Messages/), "Messages bell");
    const theme = await openHeaderThemeControl(page);
    await expectTappable(theme, "header theme button");
    const themeBefore = await page.locator("html").getAttribute("data-theme");
    const nextTheme = themeBefore === "dark" ? "light" : "dark";
    await expect(async () => {
      await (await openHeaderThemeControl(page)).click();
      await expect(page.locator("html")).toHaveAttribute("data-theme", nextTheme, { timeout: 1_000 });
    }).toPass({ timeout: 20_000 });
    await expect(await openHeaderThemeControl(page)).toHaveAccessibleName(new RegExp(`^Switch to ${nextTheme === "dark" ? "light" : "dark"} theme`));
    await page.keyboard.press("Escape");

    const primaryNav = page.getByRole("navigation", { name: "Primary" });
    await expect(primaryNav).toBeVisible();
    await expectTappable(primaryNav.getByRole("link", { name: "Explore", exact: true }), "bottom Nearby tab");
    await expectTappable(primaryNav.getByRole("link", { name: "Tonight", exact: true }), "bottom Tonight tab");
    await expectTappable(siteNav.getByRole("link", { name: /^Pub Pal/ }), "header Pal button");
    await expectTappable(primaryNav.getByRole("link", { name: "Social", exact: true }), "bottom Social tab");

    await expectNoHorizontalOverflow(page);
    expect(errors).toEqual([]);
  });

  test("empty state feeds the growth loop without clipping", async ({ page }) => {
    await page.goto("/activity");

    // Since the unified Social shell (#765) the way onward from an empty feed
    // is Social itself; /feed is a retired alias of it. The head's quiet link
    // is that one door, so the empty state does not print a second.
    await page.getByRole("link", { name: "Find your lot" }).click();
    await expect(page).toHaveURL(/\/social$/);
    await expect(page.getByRole("navigation", { name: "Primary" })).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });

  test("populated notifications expose thumb-safe actor and subject links", async ({ page }) => {
    const errors = pageErrors(page);
    const markReadPayloads: unknown[] = [];
    await page.unroute("**/api/notifications**");
    await page.route("**/api/notifications**", async (route) => {
      if (route.request().method() === "POST") {
        markReadPayloads.push(route.request().postDataJSON());
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ notifications: [], unread: 0 }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          unread: 3,
          notifications: [
            {
              id: "n-follow",
              actorHandle: "alice",
              kind: "follow",
              subjectRef: "alice",
              subjectLabel: "Alice",
              createdAt: "2026-07-13T18:00:00.000Z",
              read: false,
            },
            {
              id: "n-reaction",
              actorHandle: "bob",
              kind: "reaction",
              subjectRef: "drop-123",
              subjectLabel: "The Mobile Arms",
              createdAt: "2026-07-13T18:05:00.000Z",
              read: false,
            },
            {
              id: "n-crawl",
              actorHandle: "charlie",
              kind: "crawl_save",
              subjectRef: "victorian-soho",
              subjectLabel: "Victorian Soho",
              createdAt: "2026-07-13T18:10:00.000Z",
              read: true,
            },
          ],
        }),
      });
    });

    const response = await page.goto("/activity");
    expect(response?.status()).toBe(200);

    const list = page.locator(".activityList");
    await expect(list).toBeVisible();
    await expect(list.locator(".activityItem")).toHaveCount(3);
    await expect(list.locator(".activityItem.isUnread")).toHaveCount(2);
    await expect
      .poll(() => markReadPayloads.length, { message: "activity should mark notifications read" })
      .toBeGreaterThan(0);
    expect(markReadPayloads[0]).toMatchObject({ handle: "mobileqa" });

    const firstItem = list.locator(".activityItem").first();
    await expectTappable(firstItem.getByRole("link", { name: "@alice" }), "activity actor link");
    await expectTappable(firstItem.getByRole("link", { name: "View" }), "activity follow subject link");
    await expect(firstItem.getByRole("link", { name: "View" })).toHaveAttribute("href", "/u/alice");

    const reactionItem = list.locator(".activityItem").nth(1);
    await expectTappable(reactionItem.getByRole("link", { name: "@bob" }), "reaction actor link");
    await expectTappable(reactionItem.getByRole("link", { name: "View" }), "reaction subject link");
    await expect(reactionItem.getByRole("link", { name: "View" })).toHaveAttribute(
      "href",
      "/map?drop=drop-123",
    );

    const crawlItem = list.locator(".activityItem").nth(2);
    await expectTappable(crawlItem.getByRole("link", { name: "@charlie" }), "crawl actor link");
    await expectTappable(crawlItem.getByRole("link", { name: "View" }), "crawl subject link");
    await expect(crawlItem.getByRole("link", { name: "View" })).toHaveAttribute(
      "href",
      "/crawls/victorian-soho",
    );

    await expectNoHorizontalOverflow(page);
    expect(errors).toEqual([]);
  });
});
