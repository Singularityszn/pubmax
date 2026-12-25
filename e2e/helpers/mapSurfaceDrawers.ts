import { expect, type Locator, type Page } from "@playwright/test";

export function desktopPlannerDrawer(page: Page) {
  return page.locator(".mapDrawer.left.springDrawer");
}

export function desktopVenueDrawer(page: Page) {
  return page.locator(".mapDrawer.right.springDrawer");
}

/** The stops of a plan: a wide screen's "Your plan" column, or the route panel below 1024px. */
export function planStops(planner: Locator) {
  return planner.locator(".planColumnStops > li, .routeList > li");
}

/** Shows the route tools that "Your plan" keeps behind More options. */
export async function openPlanOptions(planner: Locator): Promise<void> {
  const more = planner.locator(".planColumnMore");
  await expect(more).toBeVisible();
  if ((await more.getAttribute("open")) === null) await more.locator("summary").click();
}

export async function expectSoleDesktopDrawer(
  page: Page,
  owner: "planner" | "venue",
  timeout = 90_000,
): Promise<void> {
  const planner = desktopPlannerDrawer(page);
  const venue = desktopVenueDrawer(page);
  await expect(async () => {
    await expect(page.locator(".mapDrawer.springDrawer.open")).toHaveCount(1, {
      timeout: 2_000,
    });
    await expect(planner).toHaveAttribute(
      "aria-hidden",
      owner === "planner" ? "false" : "true",
      { timeout: 2_000 },
    );
    await expect(venue).toHaveAttribute(
      "aria-hidden",
      owner === "venue" ? "false" : "true",
      { timeout: 2_000 },
    );
  }).toPass({ timeout });
}
