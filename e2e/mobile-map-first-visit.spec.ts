import { expect, test } from "@playwright/test";
import { expectMapLoadingFrameReleased, expectMobileMapShellReady, mobileMapShellControl } from "./helpers/mobileMapShell";
import { installDeterministicMapBasemap } from "./helpers/mapNetworkFixtures";

test.use({ serviceWorkers: "block" });

const VIEWPORTS = [
  { width: 320, height: 568 },
  { width: 390, height: 844 },
  { width: 430, height: 932 },
] as const;

test("city changes retain one map and the destination coverage note", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await installDeterministicMapBasemap(page);
  await page.addInitScript(() => {
    localStorage.setItem("pubmax-tour-v1-done", "1");
    localStorage.setItem("pubmax_onboarding_dismissed", "1");
    sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
    localStorage.setItem("pubmax:map-first-visit-arrival:v1", "dismissed");
  });
  const identityErrors: string[] = [];
  page.on("console", message => {
    if (message.type() === "error" && /same key|duplicate key/i.test(message.text())) identityErrors.push(message.text());
  });
  page.on("pageerror", error => identityErrors.push(error.message));
  await page.goto("/map/london");
  await expectMobileMapShellReady(page);
  await page.locator(".mapStage").evaluate(element => element.setAttribute("data-identity-proof", "london"));
  const area = await mobileMapShellControl(page, "area");
  const sheet = page.locator('.mobileSheetPortal[data-sheet-kind="choose-area"]');
  await area.click();
  await expect(sheet.getByRole("heading", { name: "Other cities" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  await expect(page.locator(".mapStage")).toHaveAttribute("data-identity-proof", "london");

  for (const city of ["Manchester", "Glasgow", "London", "Manchester"]) {
    await area.click();
    await expect(sheet).toBeVisible();
    await sheet.getByRole("button", { name: city, exact: true }).click();
    await expectMobileMapShellReady(page);
    await expect(area).toHaveAccessibleName(new RegExp(`Map area: ${city}\\. Change city`));
    await expect(page.locator(".mapStage")).toHaveCount(1);
    await expect(page.locator(".maplibregl-canvas")).toHaveCount(1);
    if (city === "London") {
      await expect(page.locator(".cityPubsOnlyNote")).toHaveCount(0);
    } else {
      await expect(page.locator(".cityPubsOnlyNote")).toHaveCount(1);
      await expect(page.locator(".cityPubsOnlyNote")).toBeVisible();
      await expect(page.locator(".cityPubsOnlyNote")).toContainText("Few prices here yet.");
    }
    const screenshot = test.info().outputPath(`city-${city}.png`);
    await page.screenshot({ path: screenshot });
    await test.info().attach(`city-${city}`, { path: screenshot, contentType: "image/png" });
    await expect(page.locator(".mapStage")).not.toHaveAttribute("data-identity-proof", "london");
  }
  expect(identityErrors).toEqual([]);
});

for (const viewport of VIEWPORTS) {
  test(`${viewport.width}px first visit leaves location to the reader`, async ({ page }) => {
    let locationRequests = 0;
    await page.exposeFunction("countLocationRequest", () => { locationRequests++; });
    await page.addInitScript(() => {
      localStorage.setItem("pubmax-tour-v1-done", "1");
      localStorage.setItem("pubmax_onboarding_dismissed", "1");
      sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
      localStorage.setItem("pubmaxx:analytics-consent:v1", "denied");
      Object.defineProperty(navigator, "geolocation", {
        value: {
          getCurrentPosition(_: PositionCallback, failure: PositionErrorCallback) {
            void (window as unknown as { countLocationRequest: () => Promise<void> }).countLocationRequest();
            failure({ code: 1, message: "Permission denied" } as GeolocationPositionError);
          },
        },
      });
    });
    await page.setViewportSize(viewport);
    await installDeterministicMapBasemap(page);
    await page.goto("/map/manchester");
    await expectMapLoadingFrameReleased(page);
    const locate = await mobileMapShellControl(page, "nearMe");
    await expect(page.locator(".maplibregl-canvas")).toBeVisible();
    await expect(page.locator(".mapArrivalCard, .fairPintCard, .mobileMapTopbar")).toHaveCount(0);
    await expect(page.locator(".exploreMapDock .cityPubsOnlyNote")).toBeVisible();
    expect(locationRequests).toBe(0);

    await locate.click();
    await expect.poll(() => locationRequests).toBe(1);
    const problem = page.locator(".exploreMapDock").getByRole("alert");
    await expect(problem).toBeVisible();
    await problem.getByRole("button", { name: "Pick an area" }).click();
    await expect(page.locator('.mobileSheetPortal[data-sheet-kind="choose-area"]')).toBeVisible();
  });
}
