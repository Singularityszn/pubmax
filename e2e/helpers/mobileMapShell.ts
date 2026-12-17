import { expect, type Locator, type Page } from "@playwright/test";

import { LOG_PRICE_DOOR_LABEL } from "@/lib/logPriceDoorLabel";
import { MAP_CANVAS_READINESS_CEILING_MS } from "@/lib/mapCanvasAvailability";

export function mobileVenueSheet(page: Page): Locator {
  return page.locator('.mobileSheetPortal[data-sheet-kind="venue"]');
}

export function mobileVenuePriceButton(page: Page): Locator {
  return mobileVenueSheet(page).getByRole("button", { name: LOG_PRICE_DOOR_LABEL, exact: true });
}

export async function openMobileVenuePriceDetails(page: Page): Promise<void> {
  await expectMobileMapShellReady(page);
  const fold = mobileVenueSheet(page).locator("#venueFold-price");
  await fold.locator("summary", { hasText: "Price details" }).click();
  await expect(fold).toHaveAttribute("open", "");
}

export async function openMobileFilterRefinements(sheet: Locator): Promise<void> {
  const disclosure = sheet.locator(".mobileFilterDisclosure");
  await expect(disclosure).toBeVisible();
  if ((await disclosure.getAttribute("open")) === null) {
    await disclosure.locator(":scope > summary").click();
  }
  await expect(disclosure).toHaveAttribute("open", "");
}

/**
 * Headroom past the product's ceiling. When the canvas never reports in, the
 * shell's own 18s clock starts in a post-hydration effect, after `goto` has
 * already returned, and the fallback still owes a render once it fires, so a
 * wait that ends exactly at the ceiling can expire just before the shell shows.
 */
const MOBILE_MAP_SHELL_SLACK_MS = 5_000;

/**
 * The least a spec may wait for the phone map shell. The shell is held until
 * the map's loading frame lets go (`mobileShellReady` in components/PubMap.tsx),
 * and with a slow or unreachable basemap style that frame lets go only after
 * the 8s style-load timeout and the fallback's answer. The default 10s expect
 * timeout raced that and flaked twice on CI (PR #2104), so the floor is the
 * shell's own readiness ceiling, read from the product rather than retyped,
 * plus the slack above.
 */
const MOBILE_MAP_SHELL_READY_MS =
  MAP_CANVAS_READINESS_CEILING_MS + MOBILE_MAP_SHELL_SLACK_MS;

/** Wait for the live map to mount and release its shared loading frame. */
export async function expectMapLoadingFrameReleased(page: Page): Promise<void> {
  await expect(page.locator(".mapStage:has(.maplibreMap canvas):not(:has(.mapLoading))")).toBeVisible({
    timeout: MOBILE_MAP_SHELL_READY_MS,
  });
}

/**
 * Wait for the phone shell to mount, including when a sheet hides its top bar.
 * A slower test can pass a longer budget.
 */
export async function expectMobileMapShellReady(
  page: Page,
  timeout: number = MOBILE_MAP_SHELL_READY_MS,
): Promise<void> {
  await expect(page.locator(".mapTopBar, .mobileMapSearchRow").first()).toBeAttached({
    timeout: Math.max(timeout, MOBILE_MAP_SHELL_READY_MS),
  });
}

export type MobileMapShellControl = "search" | "area" | "filters" | "more" | "nearMe" | "drink";

function shellControlLocator(page: Page, control: MobileMapShellControl): Locator {
  const dock = page.locator(".mapTopBar");
  switch (control) {
    case "search":
      return dock.getByRole("button", { name: /, search the map$/ });
    case "area":
      return dock.getByRole("button", { name: /^Map area:/ });
    case "filters":
      return dock.getByRole("button", { name: /^Filters/ });
    case "more":
      return dock.getByRole("button", { name: "More map controls", exact: true });
    case "nearMe":
      return page.locator(".exploreMapEdge .mobileMapLocateFab");
    case "drink":
      return dock.getByRole("button", { name: /Drink shown on the map/ });
  }
}

/**
 * One of the phone shell's controls, once the shell is on screen. The wait is
 * the shell's, not the control's: a control the product hides (Near me while
 * search owns the top) is returned as a locator that
 * resolves to nothing, for the caller to assert on.
 */
export async function mobileMapShellControl(
  page: Page,
  control: MobileMapShellControl,
  timeout?: number,
): Promise<Locator> {
  await expectMobileMapShellReady(page, timeout);
  await expect(page.locator(".mapTopBar")).toBeVisible({
    timeout: Math.max(timeout ?? MOBILE_MAP_SHELL_READY_MS, MOBILE_MAP_SHELL_READY_MS),
  });
  return shellControlLocator(page, control);
}

export async function openMobileMapLayers(page: Page): Promise<Locator> {
  await (await mobileMapShellControl(page, "more")).click();
  const sheet = page.locator('.mobileSheetPortal[data-sheet-kind="layers"]:visible');
  await sheet.getByRole("tab", { name: "Layers", exact: true }).click();
  return sheet;
}

export async function openNearbyListFromMobileMap(page: Page): Promise<void> {
  const layers = await openMobileMapLayers(page);
  await layers.getByRole("link", { name: "Nearby list", exact: true }).click();
}

export async function openPlanFromMobileMap(page: Page): Promise<void> {
  const layers = await openMobileMapLayers(page);
  await layers.locator(".mobilePlannerLaunch").click();
}

/**
 * Tap "Log a price" on the phone map: More map controls, its Layers tab, then
 * the door (components/map/MapPriceLogDoor.tsx). The floating create button
 * carried this row until the five-tab dock (captain, 1 Nov 2026). A dropped
 * tap on a server-painted control is retried, never asserted harder on.
 */
export async function tapMapLogPrice(page: Page): Promise<void> {
  const more = await mobileMapShellControl(page, "more");
  const sheet = page.locator('.mobileSheetPortal[data-sheet-kind="layers"]:visible');
  const door = sheet.getByRole("link", { name: "Log a price", exact: true });
  await expect(async () => {
    if (!(await sheet.isVisible()) && await more.getAttribute("aria-expanded") !== "true") await more.click();
    await expect(sheet).toBeVisible();
    if (!(await door.isVisible())) await sheet.getByRole("tab", { name: "Layers", exact: true }).click();
    await expect(door).toBeVisible();
  }).toPass({ timeout: 20_000 });
  await door.click();
}

export async function openBlankPintDropFromMap(page: Page): Promise<void> {
  await tapMapLogPrice(page);
  const picker = page.locator(".logIntentFallback:visible");
  await expect(picker.getByRole("button", { name: "Search pubs", exact: true })).toBeVisible();
  await expect(picker.getByRole("button", { name: "Near me", exact: true })).toBeVisible();
  await expect(page.getByRole("form", { name: "Pint Drop composer" })).toHaveCount(0);
  const pub = picker.locator(".logIntentNearbyBtn").first();
  const name = await pub.locator(":scope > span").first().innerText();
  expect(name.trim()).not.toBe("");
  await pub.click();
  const sheet = page.locator('.mobileSheetPortal[data-sheet-kind="venue"]');
  await expect(sheet.getByRole("heading", { level: 2, name, exact: true })).toBeVisible();
  await expect(sheet.getByRole("tab", { name: "Prices" })).toHaveAttribute("aria-selected", "true");
  const panel = sheet.getByRole("tabpanel", { name: "Prices" });
  const composer = panel.getByRole("form", { name: "Pint Drop composer" });
  await expect(composer.getByText(name, { exact: true })).toBeVisible();
  const input = composer.getByRole("textbox", { name: "What did it cost?" });
  await expect(input).toBeVisible();
  await expect(input).toBeEditable();
  await expect(input).toHaveValue("");
}

/**
 * A deterministic London status feed, so a spec says which TfL state it means
 * rather than inheriting whatever the network answers. "urgent" carries one
 * line with Severe delays (`isUrgentTubeStatus`, lib/mapChromeTiers.ts), which
 * is what puts the TfL control on the phone map edge; "routine" carries only a
 * minor delay and a planned closure, so the resting map shows no TfL control
 * and the feed lives in More map controls, Transit.
 */
export async function routeTubeStatus(page: Page, kind: "urgent" | "routine"): Promise<void> {
  await page.route("**/api/citymcp/status**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        asOf: new Date().toISOString(),
        signals: [],
        tubeLines:
          kind === "urgent"
            ? [
                { line: "Central", status: "Minor delays" },
                { line: "Victoria", status: "Severe delays", disruption: "Signal failure" },
              ]
            : [
                { line: "Central", status: "Minor delays" },
                { line: "Jubilee", status: "Planned closure" },
              ],
      }),
    }),
  );
}
