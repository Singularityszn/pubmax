import { type Page } from "@playwright/test";

import { createReadyPlan, futurePlanStart } from "./helpers/realPlanAuth";
import { expect, test } from "./helpers/realPlanHost";
import { chooseDescribeFirstStopCount, describeFirstQuery, describeFirstSubmit } from "./helpers/planDescribeFirst";
import { expectLayoutSettled } from "./helpers/layoutSettled";
import { installDeterministicMapBasemap } from "./helpers/mapNetworkFixtures";
import { expectMapLoadingFrameReleased, openNearbyListFromMobileMap } from "./helpers/mobileMapShell";
import { UI_UX_CHROMIUM_ARGS } from "../scripts/lib/uiUxBattleTestBrowser.mjs";

test.use({ serviceWorkers: "block", launchOptions: { args: [...UI_UX_CHROMIUM_ARGS] } });

function futureLondonFirstPint(): string {
  const when = futurePlanStart();
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(when);
  const lookup = (type: string) => parts.find((part) => part.type === type)?.value ?? "00";
  return `${lookup("year")}-${lookup("month")}-${lookup("day")}T${lookup("hour")}:${lookup("minute")}`;
}

const SAVED_STOPS = [
  { venueId: "venue-yhodj6", venueName: "The Alexandra" },
  { venueId: "venue-11e0hkh", venueName: "The Belle Vue" },
  { venueId: "venue-e7wfn7", venueName: "The Coach & Horses" },
  { venueId: "venue-l5qye7", venueName: "The Bread & Roses" },
];

async function openSavedPlan(page: Page, planUrl: string) {
  const sessionPath = `/api/plans/${new URL(planUrl, page.url()).pathname.split("/").at(-1)}/session`;
  const [session] = await Promise.all([
    // The first restore can be cancelled when Supabase answers, so read one that completed.
    page.waitForResponse(async response => response.request().method() === "GET"
      && new URL(response.url()).pathname === sessionPath
      && await response.finished() === null),
    page.goto(planUrl, { waitUntil: "domcontentloaded" }),
  ]);
  expect(session.ok()).toBe(true);
  expect(await session.json()).toMatchObject({ active: true, role: "host" });
}

async function lockedPlanMap(page: Page) {
  const mapCard = page.locator(".planRouteMiniMap--clickable");
  await expect(mapCard).toBeVisible();
  await expect(page.locator(".planRouteMiniMap__canvas.maplibreMap")).toBeVisible();
  await expect(page.locator(".planRouteMiniMap__canvas .maplibregl-canvas")).toBeVisible();
  // An open credit panel covers the last stop.
  await expect(page.locator(".planRouteMiniMap__attrib .maplibregl-ctrl-attrib-button")).toBeVisible();
  await expect(page.locator(".planRouteMiniMap__attrib .maplibregl-ctrl-attrib-inner")).toBeHidden();

  const walkingLink = page.getByRole("link", { name: "See the walking route", exact: true });
  const routeHref = await walkingLink.getAttribute("href");
  if (!routeHref) throw new Error("The locked Plan has no walking route.");
  const route = new URL(routeHref, page.url());
  expect(route.pathname).toBe("/map");
  expect(route.searchParams.get("mode")).toBe("build");
  const stopLinks = page.getByRole("link", { name: "Open on the map", exact: true });
  await expect(stopLinks).toHaveCount(4);
  const stopIds = await stopLinks.evaluateAll((links) =>
    links.map((link) => new URL(link.getAttribute("href") ?? "", location.href).searchParams.get("sel")),
  );
  expect(stopIds).toEqual(SAVED_STOPS.map(stop => stop.venueId));
  expect(route.searchParams.get("pubs")?.split(",")).toEqual(stopIds);
  await expect(mapCard).toHaveAttribute("href", routeHref);
  return { mapCard, walkingLink, routeHref, planUrl: page.url() };
}

async function expectWalkingRoute(page: Page, routeHref: string) {
  await expect(page).toHaveURL(routeHref);
  await expect(page).toHaveURL(/\/map\?mode=build&pubs=/);
  await expectMapLoadingFrameReleased(page);
  await expect(page.locator(".mapCanvasWrap")).toHaveAttribute("data-route-stops", "4");
  await expect(page).toHaveURL(routeHref);
}

test.describe("locked plan route map", { tag: "@disposable-plan-auth" }, () => {
  test.beforeEach(async ({ page }) => {
    // The identity nudge (lib/identityNudge.ts) fires after the plan locks and
    // lays a backdrop over the route card this test taps. It has its own
    // coverage; pre-dismissing it is what a returning visitor already carries.
    await page.addInitScript(() => {
      window.localStorage.setItem("pubmax:identityNudge:dismissedAt:v1", String(Date.now()));
    });
    await installDeterministicMapBasemap(page, { singleRasterTile: true });
  });

  test("the host can generate and lock a four-stop walking route", async ({ page }) => {
    await page.goto("/plan");
    await chooseDescribeFirstStopCount(page, 4);
    await describeFirstQuery(page).fill("Quiet in Clapham for 4, not pricey");
    await describeFirstSubmit(page).click();
    await expect(page.getByText("Route ready. Review the preview")).toBeVisible();
    await page.getByLabel("First pint").fill(futureLondonFirstPint());
    await page.getByRole("button", { name: "Regenerate route", exact: true }).click();
    const lock = page.getByRole("button", { name: "Lock it in", exact: true });
    await expect(lock).toBeEnabled();
    await lock.click();
    await expect(page).toHaveURL(/\/plan\/[0-9a-f-]{36}(?:#share)?$/);
    const walkingLink = page.getByRole("link", { name: "See the walking route", exact: true });
    await expect(walkingLink).toHaveAttribute("href", /^\/map\?mode=build&pubs=/);
    await expect(page.locator(".planRouteMiniMap--clickable")).toHaveAttribute("href", (await walkingLink.getAttribute("href"))!);
    await expect(page.getByRole("link", { name: "Open on the map", exact: true })).toHaveCount(4);
    await expect(page.getByRole("button", { name: "Edit route", exact: true })).toBeEnabled();
  });

  async function editByKeyboard({ page }: { page: Page }) {
    const { walkingLink, routeHref: originalHref } = await lockedPlanMap(page);
    const edit = page.getByRole("button", { name: "Edit route", exact: true });
    await edit.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("button", { name: "Editing", exact: true })).toBeEnabled();
    const close = page.getByRole("button", { name: "Close editor", exact: true });
    await close.focus();
    await page.keyboard.press("Enter");
    await expect(edit).toBeFocused();

    await page.keyboard.press("Enter");
    await page.getByRole("list", { name: "Stops, in walking order" })
      .getByRole("listitem").first().getByRole("link").focus();
    await page.keyboard.press("Alt+ArrowDown");
    const mapLink = page.getByRole("navigation", { name: "Site navigation" })
      .getByRole("link", { name: "Explore", exact: true });
    await expect(mapLink).toHaveAttribute("href", originalHref);

    let releaseResponse = () => {};
    let markResponseReady = () => {};
    const heldResponse = new Promise<void>((resolve) => { releaseResponse = resolve; });
    const responseReady = new Promise<void>((resolve) => { markResponseReady = resolve; });
    const planId = new URL(page.url()).pathname.split("/").at(-1)!;
    await page.route(`**/api/plans/${planId}`, async (route) => {
      if (route.request().method() !== "PATCH") return route.continue();
      const response = await route.fetch();
      markResponseReady();
      await heldResponse;
      await route.fulfill({ response });
    });
    const save = page.getByRole("button", { name: "Save route changes", exact: true });
    await save.focus();
    await page.keyboard.press("Enter");
    try {
      await responseReady;
      await expect(page.getByRole("button", { name: "Editing", exact: true })).toBeDisabled();
      await expect(page.getByRole("button", { name: "Saving…", exact: true })).toBeDisabled();
    } finally {
      releaseResponse();
    }
    await expect(page.getByText("Route saved. The new order is the plan's route now.", { exact: true })).toBeVisible();
    await expect(edit).toBeEnabled();
    await expect(edit).toBeFocused();
    await expect(walkingLink).not.toHaveAttribute("href", originalHref);
    await expect(mapLink).toHaveAttribute("href", (await walkingLink.getAttribute("href"))!);

    // Root text-size emulation, not browser zoom or native Dynamic Type.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
    await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).fontSize)).toBe("32px");
    await page.evaluate(() => document.fonts.ready);
    await edit.scrollIntoViewIfNeeded();
    await expectLayoutSettled(edit);
    await edit.focus();
    await expect(edit).toBeFocused();
    const editGeometry = await edit.evaluate((button) => {
      const rect = button.getBoundingClientRect();
      return {
        left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom,
        width: rect.width, height: rect.height,
        viewportWidth: innerWidth, viewportHeight: innerHeight,
        labelFits: button.scrollWidth <= button.clientWidth,
      };
    });
    expect(editGeometry.left).toBeGreaterThanOrEqual(0);
    expect(editGeometry.right).toBeLessThanOrEqual(editGeometry.viewportWidth);
    expect(editGeometry.top).toBeGreaterThanOrEqual(0);
    expect(editGeometry.bottom).toBeLessThanOrEqual(editGeometry.viewportHeight);
    expect(editGeometry.width).toBeGreaterThanOrEqual(44);
    expect(editGeometry.height).toBeGreaterThanOrEqual(44);
    expect(editGeometry.labelFits).toBe(true);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await walkingLink.click({ trial: true });
    const stopNames = page.locator(".planRoute__stopsTrack .planRoute__body > strong");
    const stopLinks = page.getByRole("link", { name: "Open on the map", exact: true });
    const savedIds = new URL((await walkingLink.getAttribute("href"))!, page.url()).searchParams.get("pubs")!.split(",");
    const [first, second, ...rest] = SAVED_STOPS.map(stop => stop.venueId);
    expect(savedIds).toEqual([second, first, ...rest]);
    await expect(stopNames).toHaveCount(savedIds.length);
    await expect(stopLinks).toHaveCount(savedIds.length);
    for (let index = 0; index < savedIds.length; index += 1) {
      const name = stopNames.nth(index);
      await name.scrollIntoViewIfNeeded();
      await expect(name).toBeVisible();
      expect(await name.evaluate((element) => {
        const rect = element.getBoundingClientRect();
        return element.scrollWidth <= element.clientWidth && rect.left >= 0 && rect.right <= innerWidth;
      })).toBe(true);
      await stopLinks.nth(index).click({ trial: true });
      await stopLinks.nth(index).focus();
      await expect(stopLinks.nth(index)).toBeFocused();
    }
  }

  test.describe("saved route", () => {
    test.beforeEach(async ({ page, ownClientIp, planHost }) => {
      const { planId } = await createReadyPlan(
        page.context(), ownClientIp, planHost.accessToken, "Clapham walk", SAVED_STOPS,
      );
      await openSavedPlan(page, `/plan/${planId}`);
    });

    async function openMapPreview({ page }: { page: Page }) {
      const { mapCard, routeHref } = await lockedPlanMap(page);
      await mapCard.click();
      await expectWalkingRoute(page, routeHref);
    }

    test("keyboard route save returns focus after the edit control is enabled", editByKeyboard);
    test("desktop map preview opens the walking route", openMapPreview);

    test("desktop Explore opens the walking route", async ({ page }) => {
      const { mapCard, routeHref, planUrl } = await lockedPlanMap(page);
      const navigation = page.getByRole("navigation", { name: "Site navigation" });
      const explore = navigation.getByRole("link", { name: "Explore", exact: true });
      await expect(explore).toHaveAttribute("href", routeHref);
      await explore.click();
      await expectWalkingRoute(page, routeHref);
      await openSavedPlan(page, planUrl);
      await expect(mapCard).toBeVisible();
      await expect(mapCard).toHaveAttribute("href", routeHref);
    });

    test.describe("phone", () => {
      test.use({ viewport: { width: 390, height: 844 } });

      test("map preview opens the walking route", openMapPreview);

      test("Explore leads to Nearby", async ({ page }) => {
        const { mapCard, routeHref, planUrl } = await lockedPlanMap(page);
        const navigation = page.getByRole("navigation", { name: "Primary", exact: true });
        const explore = navigation.getByRole("link", { name: "Explore", exact: true });
        await expect(explore).toHaveAttribute("href", "/map#explore");
        await explore.click();
        await openNearbyListFromMobileMap(page);
        await expect(page).toHaveURL(/\/nearby$/);
        await expect(page.getByRole("heading", { name: "Cheapest nearby", exact: true })).toBeVisible();
        await openSavedPlan(page, planUrl);
        await expect(mapCard).toBeVisible();
        await expect(mapCard).toHaveAttribute("href", routeHref);
      });
    });
  });
});
