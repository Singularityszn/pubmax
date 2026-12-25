import { type Page } from "@playwright/test";

import { createReadyPlan, isSignedInPlanSessionRead } from "./helpers/realPlanAuth";
import { expect, test } from "./helpers/realPlanHost";
import { chooseDescribeFirstStopCount, describeFirstQuery, describeFirstSubmit } from "./helpers/planDescribeFirst";
import { setFirstPintIn } from "./helpers/planFirstPint";
import { installDeterministicMapBasemap } from "./helpers/mapNetworkFixtures";
import { expectMapLoadingFrameReleased } from "./helpers/mobileMapShell";
import { UI_UX_CHROMIUM_ARGS } from "../scripts/lib/uiUxBattleTestBrowser.mjs";

test.use({ serviceWorkers: "block", launchOptions: { args: [...UI_UX_CHROMIUM_ARGS] } });

const SAVED_STOPS = [
  { venueId: "venue-yhodj6", venueName: "The Alexandra" },
  { venueId: "venue-11e0hkh", venueName: "The Belle Vue" },
  { venueId: "venue-e7wfn7", venueName: "The Coach & Horses" },
  { venueId: "venue-l5qye7", venueName: "The Bread & Roses" },
];

async function openSavedPlan(page: Page, planUrl: string) {
  const planId = new URL(planUrl, page.url()).pathname.split("/").at(-1)!;
  const [session] = await Promise.all([
    page.waitForResponse(response => isSignedInPlanSessionRead(response, planId)),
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
    await expect(page.getByText("Route ready.")).toBeVisible();
    await setFirstPintIn(page, 6 * 60);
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
    });
  });
});
