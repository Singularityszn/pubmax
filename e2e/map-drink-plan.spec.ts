import { drinkLensUnknownRowLabel } from "@/lib/mapExperienceLens";
import { readFile } from "node:fs/promises";
import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./helpers/ownClientIp";
import { desktopPlannerDrawer, expectSoleDesktopDrawer } from "./helpers/mapSurfaceDrawers";
import { advanceUrlSync } from "./helpers/crawlUrlSync";
import { openMobileFilterRefinements, openMobileMapLayers } from "./helpers/mobileMapShell";

async function dismissMapOnboarding(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem("pubmax-tour-v1-done", "1");
    localStorage.setItem("pubmax_onboarding_dismissed", "1");
    sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
    localStorage.setItem("pubmax:map-first-visit-arrival:v1", "dismissed");
    localStorage.setItem("pubmaxx:analytics-consent:v1", "denied");
  });
}

for (const drink of ["beer", "wine", "gin"] as const) {
  test(`${drink} plan preserves its drink when shared and reopened`, async ({ page }, testInfo) => {
    await page.clock.install();
    await page.setViewportSize({ width: 1440, height: 900 });
    await dismissMapOnboarding(page);
    const stops = "venue-149rmv7,venue-1vle947";
    const response = await page.goto(`/map?drink=${drink}&mode=build&pubs=${stops}`);
    expect(response?.status()).toBe(200);
    const toggle = page.getByRole("button", { name: /^(Plan a pub crawl|Close plan)$/ });
    await expect(async () => {
      if (await toggle.getAttribute("aria-pressed") !== "true") await toggle.click();
      await expect(toggle).toHaveAttribute("aria-pressed", "true", { timeout: 1_000 });
    }).toPass({ timeout: 30_000 });
    await expectSoleDesktopDrawer(page, "planner");
    const route = desktopPlannerDrawer(page).locator(".routePanel");
    await expect(route.locator(".routeList > li")).toHaveCount(2);
    if (drink === "beer") {
      await expect(route.getByRole("radio", { name: "Pint", exact: true })).toHaveAttribute("aria-checked", "true");
      await expect(route.locator(".routeList > li > button p").filter({ hasText: "£6.15" })).toHaveText("£6.15");
      await expect(route.locator(".routeList")).not.toContainText("AMSTEL");
      await expect(route.locator(".routeMetrics")).toContainText("£6.15");
      await expect(route.locator(".routeMetrics")).toContainText("known subtotal · 1 of 2 stops priced");
      await expect(route.locator(".routeMetrics")).not.toContainText("estimated round");
      await expect(route.getByRole("button", { name: "Save as story", exact: true })).toHaveCount(1);
    } else {
      await expect(route.getByRole("heading", { name: `${drink === "wine" ? "Wine" : "Gin"} plan`, exact: true })).toBeVisible();
      if (drink === "wine") {
        await expect(route.locator(".routeMetrics")).toContainText("£7.30");
        await expect(route.locator(".routeMetrics")).toContainText("known subtotal · 1 of 2 stops priced");
      } else {
        await expect(route.locator(".routeMetrics")).toContainText("Not recorded");
      }
      await expect(route.locator(".routeList")).not.toContainText("AMSTEL");
      await expect(route.getByRole("button", { name: "Save as story", exact: true })).toHaveCount(0);
    }
    await route.locator(".routeHeader").scrollIntoViewIfNeeded();
    await route.getByRole("button", { name: "Start this crawl", exact: true }).click();
    const crawlProgress = route.getByTestId("crawl-progress");
    await crawlProgress.getByRole("button", { name: "Mark complete", exact: true }).click();
    await expect(
      crawlProgress.getByRole("status").filter({ hasText: /^Crawl complete: 2\/2 stops$/ }),
    ).toHaveText("Crawl complete: 2/2 stops");
    const shared = route.getByTestId("crawl-share-open");
    await expect(shared).toBeVisible();
    const href = await shared.getAttribute("href");
    const params = new URL(href!, "http://localhost").searchParams;
    expect(params.get("pubs")).toBe(stops);
    expect(params.get("drink")).toBe(drink);
    // The share control is a client-side Link: wait for its URL to land, or
    // the reload can replay the page the click is still leaving.
    const landed = page.waitForURL(new URL(href!, page.url()).href);
    await shared.click();
    await landed;
    await page.reload();
    expect(new URL(page.url()).searchParams.get("drink")).toBe(drink);
    await expect(async () => {
      if (await toggle.getAttribute("aria-pressed") !== "true") await toggle.click();
      await expect(toggle).toHaveAttribute("aria-pressed", "true", { timeout: 1_000 });
    }).toPass({ timeout: 30_000 });
    await expectSoleDesktopDrawer(page, "planner");
    await expect(route.locator(".routeList > li")).toHaveCount(2);
    await expect(route.locator(".routeList > li").nth(0)).toContainText("Duke of York");
    await expect(route.locator(".routeList > li").nth(1)).toContainText("The Sir Christopher Hatton");
    if (drink === "beer") {
      await expect(route.getByRole("radio", { name: "Pint", exact: true })).toHaveAttribute("aria-checked", "true");
      await expect(route.locator(".routeList > li > button p").filter({ hasText: "£6.15" })).toHaveText("£6.15");
      await expect(route.locator(".routeList")).not.toContainText("AMSTEL");
      await expect(route.locator(".routeMetrics")).toContainText("£6.15");
      await expect(route.locator(".routeMetrics")).toContainText("known subtotal · 1 of 2 stops priced");
      await expect(route.locator(".routeMetrics")).not.toContainText("estimated round");
      await expect(route.getByRole("button", { name: "Save as story", exact: true })).toHaveCount(1);
    } else {
      await expect(route.getByRole("heading", { name: `${drink === "wine" ? "Wine" : "Gin"} plan`, exact: true })).toBeVisible();
      if (drink === "wine") {
        await expect(route.locator(".routeMetrics")).toContainText("£7.30");
        await expect(route.locator(".routeMetrics")).toContainText("known subtotal · 1 of 2 stops priced");
      } else {
        await expect(route.locator(".routeMetrics")).toContainText("Not recorded");
      }
      await expect(route.locator(".routeList")).not.toContainText("AMSTEL");
      await expect(route.getByRole("button", { name: "Save as story", exact: true })).toHaveCount(0);
    }
    if (drink === "beer") {
      await expect(route.getByRole("button", { name: "Hide line", exact: true })).toHaveAttribute("aria-pressed", "true");
    }
    await advanceUrlSync(page);
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await route.locator(".routeHeader").scrollIntoViewIfNeeded();
    const copyLink = route.getByRole("button", { name: "Copy a shareable link to this crawl", exact: true });
    await copyLink.click();
    await expect(copyLink).toHaveText("Copied");
    const copiedLink = new URL(await page.evaluate(() => navigator.clipboard.readText()));
    await testInfo.attach("reopened-share-context", {
      body: Buffer.from(JSON.stringify({
        locationDrink: new URL(page.url()).searchParams.get("drink"),
        copiedDrink: copiedLink.searchParams.get("drink"),
        copiedStops: copiedLink.searchParams.get("pubs"),
      })),
      contentType: "application/json",
    });
    expect(new URL(page.url()).searchParams.get("drink")).toBe(drink);
    expect(copiedLink.searchParams.get("drink")).toBe(drink);
    expect(copiedLink.searchParams.get("pubs")).toBe(stops);
  });
}

test("ordinary Beer plans keep their default URL after synchronization and copying", async ({ page }) => {
  await page.clock.install();
  await page.setViewportSize({ width: 1440, height: 900 });
  await dismissMapOnboarding(page);
  const stops = "venue-149rmv7,venue-1vle947";
  const response = await page.goto(`/map?mode=build&pubs=${stops}`);
  expect(response?.status()).toBe(200);
  const toggle = page.getByRole("button", { name: /^(Plan a pub crawl|Close plan)$/ });
  await expect(async () => {
    if (await toggle.getAttribute("aria-pressed") !== "true") await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "true", { timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  await expectSoleDesktopDrawer(page, "planner");
  const route = desktopPlannerDrawer(page).locator(".routePanel");
  await expect(route.locator(".routeList > li")).toHaveCount(2);
  await expect(route.getByRole("radio", { name: "Pint", exact: true })).toHaveAttribute("aria-checked", "true");
  await advanceUrlSync(page);
  expect(new URL(page.url()).searchParams.get("drink")).toBeNull();
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await route.locator(".routeHeader").scrollIntoViewIfNeeded();
  const copyLink = route.getByRole("button", { name: "Copy a shareable link to this crawl", exact: true });
  await copyLink.click();
  await expect(copyLink).toHaveText("Copied");
  const copied = new URL(await page.evaluate(() => navigator.clipboard.readText()));
  expect(copied.searchParams.get("drink")).toBeNull();
  expect(copied.searchParams.get("pubs")).toBe(stops);
});

for (const drink of ["beer", "coffee", "wine", "cocktail"] as const) {
  test(`phone ${drink} plans keep the pub discovery controls`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await dismissMapOnboarding(page);
    await page.goto(`/map?mode=build&drink=${drink}&pubs=venue-149rmv7,venue-1vle947`);
    await expect(page.getByRole("button", { name: "Show whole walk", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Find pubs", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "List view of venues on the map" })).toHaveCount(0);
    const route = page.locator(".mapDrawer.left .routePanel");
    await openPhonePlanFromLayers(page, "Edit active 2-stop plan", route);
    await expect(route.locator(".routeList > li")).toHaveCount(2);
  });
}

for (const curated of [
  { id: "victorian-soho", radio: "Pint", style: "heritage", alt: null },
  { id: "soho-food-crawl", radio: "Food", style: null, alt: "food" },
] as const) {
  test(`${curated.id} Beer shares retain their drink through catalogue hydration and copying`, async ({ page }, testInfo) => {
    await page.clock.install();
    await page.setViewportSize({ width: 1440, height: 900 });
    await dismissMapOnboarding(page);
    // Existing curated shares carry the catalogue identity and ordered stops,
    // without a style. The catalogue supplies style or Food after mount.
    const stops = "venue-1ufn31x,venue-1t8siin,venue-xiesdn,venue-phqazo,venue-15i2wst";
    const response = await page.goto(`/map?drink=beer&mode=build&pubs=${stops}&crawl=${curated.id}`);
    expect(response?.status()).toBe(200);
    const toggle = page.getByRole("button", { name: /^(Plan a pub crawl|Close plan)$/ });
    await expect(async () => {
      if (await toggle.getAttribute("aria-pressed") !== "true") await toggle.click();
      await expect(toggle).toHaveAttribute("aria-pressed", "true", { timeout: 1_000 });
    }).toPass({ timeout: 30_000 });
    await expectSoleDesktopDrawer(page, "planner");
    const route = desktopPlannerDrawer(page).locator(".routePanel");
    await expect(route.locator(".routeList > li")).toHaveCount(5);
    await expect(route.getByRole("radio", { name: curated.radio, exact: true })).toHaveAttribute("aria-checked", "true");
    await advanceUrlSync(page);
    await expect.poll(() => new URL(page.url()).searchParams.get("style")).toBe(curated.style);
    await expect.poll(() => new URL(page.url()).searchParams.get("alt")).toBe(curated.alt);
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await route.locator(".routeHeader").scrollIntoViewIfNeeded();
    const copyLink = route.getByRole("button", { name: "Copy a shareable link to this crawl", exact: true });
    await copyLink.click();
    await expect(copyLink).toHaveText("Copied");
    const copied = new URL(await page.evaluate(() => navigator.clipboard.readText()));
    await testInfo.attach("curated-share-context", {
      body: Buffer.from(JSON.stringify({
        location: page.url(), copied: copied.toString(),
      })),
      contentType: "application/json",
    });
    expect(new URL(page.url()).searchParams.get("drink")).toBe("beer");
    expect(copied.searchParams.get("drink")).toBe("beer");
    expect(copied.searchParams.get("pubs")).toBe(stops);
    expect(copied.searchParams.get("style")).toBe(curated.style);
    expect(copied.searchParams.get("alt")).toBe(curated.alt);
    expect(copied.searchParams.get("crawl")).toBe(curated.id);
    await page.goto(copied.toString());
    await page.reload();
    await expect(async () => {
      if (await toggle.getAttribute("aria-pressed") !== "true") await toggle.click();
      await expect(toggle).toHaveAttribute("aria-pressed", "true", { timeout: 1_000 });
    }).toPass({ timeout: 30_000 });
    await expectSoleDesktopDrawer(page, "planner");
    await expect(route.locator(".routeList > li")).toHaveCount(5);
    await expect(route.getByRole("radio", { name: curated.radio, exact: true })).toHaveAttribute("aria-checked", "true");
    await advanceUrlSync(page);
    await expect.poll(() => new URL(page.url()).searchParams.get("style")).toBe(curated.style);
    await expect.poll(() => new URL(page.url()).searchParams.get("alt")).toBe(curated.alt);
    expect(new URL(page.url()).searchParams.get("drink")).toBe("beer");
    expect(new URL(page.url()).searchParams.get("pubs")).toBe(stops);
  });
}

async function openPhonePlanFromLayers(page: Page, name: string, opened: Locator) {
  const layers = await openMobileMapLayers(page);
  await layers.getByRole("button", { name, exact: true }).click();
  await expect(opened).toBeVisible({ timeout: 30_000 });
}

async function openPhonePlanner(page: Page, search = "drink=wine") {
  await page.setViewportSize({ width: 390, height: 844 });
  await dismissMapOnboarding(page);
  const response = await page.goto(`/map?${search}`);
  expect(response?.status()).toBe(200);
  const intent = page.locator(".mapDrawer.left .mobilePlannerIntent");
  await openPhonePlanFromLayers(page, "Plan a pub crawl", intent);
  await intent.getByRole("combobox", { name: "Stops", exact: true }).selectOption("2");
  return intent;
}

const phoneRequests = [
  { name: "the Wine map default", query: "Soho", category: "wine", zeroProof: false, alcoholFree: false },
  { name: "an explicit Gin request", query: "Gin in Soho", category: "gin", zeroProof: false, alcoholFree: false },
  { name: "an explicit no-alcohol request", query: "No alcohol tonight in Soho", category: null, zeroProof: true, alcoholFree: false },
  { name: "the Alcohol-free control", query: "Soho", category: null, zeroProof: true, alcoholFree: true },
] as const;

for (const scenario of phoneRequests) {
  test(`phone generation respects ${scenario.name}`, async ({ page }, testInfo) => {
    const intent = await openPhonePlanner(page);
    await intent.getByRole("textbox", { name: "Where, how many, what budget", exact: true }).fill(scenario.query);
    if (scenario.alcoholFree) {
      const control = intent.getByRole("button", { name: "Alcohol-free", exact: true });
      await control.click();
      await expect(control).toHaveAttribute("aria-pressed", "true");
    }
    const generatedResponse = page.waitForResponse((response) =>
      new URL(response.url()).pathname === "/api/plans/generate" &&
      response.request().method() === "POST",
    );
    await intent.getByRole("button", { name: "Make a plan", exact: true }).click();
    const response = await generatedResponse;
    const sent = response.request().postDataJSON() as { query: string; context: Record<string, unknown> };
    expect(sent.query).toBe(scenario.query);
    if (scenario.name === "the Wine map default") {
      expect(sent.context.drinkCategory).toBe("wine");
    } else {
      expect(sent.context).not.toHaveProperty("drinkCategory");
    }
    expect(response.status()).toBe(200);
    const body = await response.json() as {
      inferredContext: { drinkCategory: string | null; zeroProof: boolean };
      stops: Array<{ venueId: string }>;
    };
    expect(body.inferredContext.drinkCategory).toBe(scenario.category);
    expect(body.inferredContext.zeroProof).toBe(scenario.zeroProof);
    expect(body.stops).toHaveLength(2);
    await expect(intent.getByRole("textbox", { name: "Where, how many, what budget" })).toHaveValue(scenario.query);
    const result = intent.locator(".mobilePlannerResult");
    await expect(result).toBeVisible();
    await expect(result.locator(".mobilePlannerConfidence")).not.toContainText("one recorded pint");
    if (!scenario.zeroProof) {
      await expect(result.locator(".mobilePlannerConfidence")).toContainText("We don't have prices for the drink you picked.");
    }
    await result.scrollIntoViewIfNeeded();
    await testInfo.attach("phone-drink-plan", { body: await page.screenshot(), contentType: "image/png" });
    await page.getByRole("button", { name: "Reverse route", exact: true }).click();
    await expect(result).toHaveCount(0);
    await expect(intent.getByRole("textbox", { name: "Where, how many, what budget" })).toHaveValue(scenario.query);
  });
}

test("phone planner refuses an unsupported Gin brand before requesting a generic plan", async ({ page }, testInfo) => {
  let generationRequests = 0;
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/api/plans/generate" && request.method() === "POST") {
      generationRequests += 1;
    }
  });
  const intent = await openPhonePlanner(page, "drink=gin&brand=sipsmith");
  await intent.getByRole("textbox", { name: "Where, how many, what budget" }).fill("Soho");
  await intent.getByRole("button", { name: "Make a plan", exact: true }).click();
  const alert = intent.getByRole("alert");
  await expect(alert).toContainText("The planner cannot match Sipsmith yet.");
  expect(generationRequests).toBe(0);
  await alert.scrollIntoViewIfNeeded();
  await testInfo.attach("phone-unsupported-drink", { body: await page.screenshot(), contentType: "image/png" });
});


test("generated Gin replaces the previous Wine map context", async ({ page }, testInfo) => {
  const intent = await openPhonePlanner(page);
  await intent.getByRole("textbox", { name: "Where, how many, what budget", exact: true }).fill("Gin in Soho");
  const generatedResponse = page.waitForResponse((response) =>
    new URL(response.url()).pathname === "/api/plans/generate" && response.request().method() === "POST",
  );
  await intent.getByRole("button", { name: "Make a plan", exact: true }).click();
  const response = await generatedResponse;
  expect(response.status()).toBe(200);
  const body = await response.json() as { inferredContext: { drinkCategory: string | null }; stops: Array<{ venueId: string }> };
  expect(body.inferredContext.drinkCategory).toBe("gin");
  expect(body.stops).toHaveLength(2);
  const route = page.locator(".mapDrawer.left .routePanel");
  await expect(route.locator(".routeList > li")).toHaveCount(2);
  await expect(page).toHaveURL(/[?&]drink=gin(?:&|$)/);
  await expect(route.getByRole("heading", { name: "Gin plan", exact: true })).toBeVisible();
  await expect(route.locator(".routeMetrics")).toContainText("Not recorded");
  await expect(route.getByRole("button", { name: "Save as story", exact: true })).toHaveCount(0);
  await route.locator(".routeHeader").scrollIntoViewIfNeeded();
  await testInfo.attach("generated-drink-activation", { body: await page.screenshot(), contentType: "image/png" });
  const calendar = page.waitForEvent("download");
  await route.getByRole("button", { name: "Add to calendar (.ics)", exact: true }).click();
  const download = await calendar;
  const contents = await readFile((await download.path())!, "utf8");
  expect(contents).toContain("SUMMARY:Gin plan");
  expect(contents).toContain("gin stop");
  expect(contents).not.toContain("pint stop");
  await route.getByRole("button", { name: "Start this crawl", exact: true }).click();
  const progress = route.getByTestId("crawl-progress");
  await progress.getByRole("button", { name: "Mark complete", exact: true }).click();
  await expect(progress.getByRole("status").filter({ hasText: /^Crawl complete: 2\/2 stops$/ })).toHaveText("Crawl complete: 2/2 stops");
  const shared = route.getByTestId("crawl-share-open");
  await expect(shared).toBeVisible();
  const href = await shared.getAttribute("href");
  const params = new URL(href!, "http://localhost").searchParams;
  expect(params.get("drink")).toBe("gin");
  expect(params.get("pubs")).toBe(body.stops.map((stop) => stop.venueId).join(","));
  expect(params.has("brand")).toBe(false);
  expect(params.has("sub")).toBe(false);
  const landed = page.waitForURL(new URL(href!, page.url()).href);
  await shared.click();
  await landed;
  await page.reload();
  await openPhonePlanFromLayers(page, "Edit active 2-stop plan", route);
  await expect(route.getByRole("heading", { name: "Gin plan", exact: true })).toBeVisible();
  await expect(route.locator(".routeList > li")).toHaveCount(2);
  await expect(route.locator(".routeMetrics")).toContainText("Not recorded");
  await testInfo.attach("generated-gin-reopened", { body: await page.screenshot(), contentType: "image/png" });
});


for (const scenario of [
  { name: "the Wine map default", search: "drink=wine", query: "Soft drinks in Soho", alcoholFree: false, zeroProof: true },
  { name: "the Beer map default", search: "", query: "Soft drinks in Soho", alcoholFree: false, zeroProof: true },
  { name: "the Alcohol-free control", search: "drink=wine", query: "Coke in Soho", alcoholFree: true, zeroProof: true },
  { name: "a location-only Soft drinks request", search: "drink=soft-drink", query: "Soho", alcoholFree: false, zeroProof: false },
] as const) {
  test(`generated Soft drinks respects ${scenario.name}`, async ({ page }, testInfo) => {
    const intent = await openPhonePlanner(page, scenario.search);
    await intent.getByRole("textbox", { name: "Where, how many, what budget", exact: true }).fill(scenario.query);
    if (scenario.alcoholFree) {
      const control = intent.getByRole("button", { name: "Alcohol-free", exact: true });
      await control.click();
      await expect(control).toHaveAttribute("aria-pressed", "true");
    }
    const generatedResponse = page.waitForResponse((response) =>
      new URL(response.url()).pathname === "/api/plans/generate" && response.request().method() === "POST",
    );
    await intent.getByRole("button", { name: "Make a plan", exact: true }).click();
    const response = await generatedResponse;
    expect(response.status()).toBe(200);
    const body = await response.json() as {
      inferredContext: { drinkCategory: string | null; zeroProof: boolean };
      stops: Array<{ venueId: string }>;
    };
    await testInfo.attach("soft-drink-response", { body: JSON.stringify(body), contentType: "application/json" });
    const route = page.locator(".mapDrawer.left .routePanel");
    await expect(route.locator(".routeList > li")).toHaveCount(2);
    await testInfo.attach("soft-drink-activation", { body: await page.screenshot(), contentType: "image/png" });
    expect(body.inferredContext.drinkCategory).toBe("soft-drink");
    expect(body.inferredContext.zeroProof).toBe(scenario.zeroProof);
    expect(body.stops).toHaveLength(2);
    const sent = response.request().postDataJSON() as { context: Record<string, unknown> };
    // A request that names its drink sends no map drink: the client leaves
    // the words to the server (mapPlanDrinkDefaultContext in
    // lib/mapPlanDrinkPresentation.ts), which answered soft-drink above, so a
    // Wine or Beer map never overrides the drink asked for. Only a
    // location-only request carries the map's own Soft drinks.
    expect(sent.context.drinkCategory).toBe(scenario.zeroProof ? undefined : "soft-drink");
    await expect(page).toHaveURL(/[?&]drink=soft-drink(?:&|$)/);
    await expect(route.getByRole("heading", { name: "Soft drinks plan", exact: true })).toBeVisible();
    await expect(route.locator(".routeMetrics")).toContainText("Not recorded");
    await expect(route.locator(".routeList")).not.toContainText("pint stop");
    await expect(route.getByRole("button", { name: "Save as story", exact: true })).toHaveCount(0);
    await route.locator(".routeHeader").scrollIntoViewIfNeeded();
    await testInfo.attach("soft-drink-plan", { body: await page.screenshot(), contentType: "image/png" });
    await page.getByRole("button", { name: "Close and return to the map", exact: true }).click();
    await page.getByRole("button", { name: "More drinks. Drink shown on the map: Soft drinks", exact: true }).click();
    const drinkSheet = page.locator('.mobileSheetPortal[data-sheet-kind="drink"]');
    await expect(drinkSheet.getByRole("button", { name: "Soft drinks", exact: true })).toHaveAttribute("aria-pressed", "true");

  });
}

test("generated Soft drinks shares ordered stops and exports its drink", async ({ page }, testInfo) => {
  const intent = await openPhonePlanner(page);
  await intent.getByRole("textbox", { name: "Where, how many, what budget", exact: true }).fill("Soft drinks in Soho");
  const generatedResponse = page.waitForResponse((response) =>
    new URL(response.url()).pathname === "/api/plans/generate" && response.request().method() === "POST",
  );
  await intent.getByRole("button", { name: "Make a plan", exact: true }).click();
  const response = await generatedResponse;
  expect(response.status()).toBe(200);
  const body = await response.json() as {
    inferredContext: { drinkCategory: string | null; zeroProof: boolean };
    stops: Array<{ venueId: string }>;
  };
  expect(body.inferredContext).toMatchObject({ drinkCategory: "soft-drink", zeroProof: true });
  expect(body.stops).toHaveLength(2);
  const route = page.locator(".mapDrawer.left .routePanel");
  await expect(route.locator(".routeList > li")).toHaveCount(2);
  await expect(route.getByRole("heading", { name: "Soft drinks plan", exact: true })).toBeVisible();
  await expect(route.locator(".routeMetrics")).toContainText("Not recorded");
  const calendar = page.waitForEvent("download");
  await route.getByRole("button", { name: "Add to calendar (.ics)", exact: true }).click();
  const contents = await readFile((await (await calendar).path())!, "utf8");
  expect(contents).toContain("SUMMARY:Soft drinks plan");
  expect(contents).toContain("soft drink stop");
  expect(contents).not.toContain("pint stop");
  await route.getByRole("button", { name: "Start this crawl", exact: true }).click();
  const progress = route.getByTestId("crawl-progress");
  await progress.getByRole("button", { name: "Mark complete", exact: true }).click();
  await expect(progress.getByRole("status").filter({ hasText: /^Crawl complete: 2\/2 stops$/ })).toHaveText("Crawl complete: 2/2 stops");
  const shared = route.getByTestId("crawl-share-open");
  const sharedUrl = new URL((await shared.getAttribute("href"))!, page.url()).href;
  const params = new URL(sharedUrl).searchParams;
  const stops = body.stops.map((stop) => stop.venueId).join(",");
  expect(params.get("drink")).toBe("soft-drink");
  expect(params.get("pubs")).toBe(stops);
  expect(params.get("mode")).toBe("build");
  const landed = page.waitForURL(sharedUrl);
  await shared.click();
  await landed;
  await page.reload();
  await openPhonePlanFromLayers(page, "Edit active 2-stop plan", route);
  await expect(route.getByRole("heading", { name: "Soft drinks plan", exact: true })).toBeVisible();
  await expect(route.locator(".routeList > li")).toHaveCount(2);
  await expect(route.locator(".routeMetrics")).toContainText("Not recorded");
  // The reopened page may write its query in its own order (mode first), so
  // the link is read as its path and its sorted parameters, not as one string.
  // Every parameter still counts: a reopen that dropped mode=build would keep
  // the stops (seedCrawlState restores them) but quietly switch to suggest.
  const normalisedLink = (href: string) => {
    const url = new URL(href);
    return [url.pathname, ...[...url.searchParams].map(([key, value]) => `${key}=${value}`).sort()];
  };
  await expect.poll(() => normalisedLink(page.url())).toEqual(normalisedLink(sharedUrl));
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const copyLink = route.getByRole("button", { name: "Copy a shareable link to this crawl", exact: true });
  await route.locator(".routeHeader").scrollIntoViewIfNeeded();
  await copyLink.click();
  await expect(copyLink).toHaveText("Copied");
  const copied = new URL(await page.evaluate(() => navigator.clipboard.readText()));
  expect(copied.searchParams.get("drink")).toBe("soft-drink");
  expect(copied.searchParams.get("pubs")).toBe(stops);
  expect(copied.searchParams.get("mode")).toBe("build");
  await testInfo.attach("soft-drink-reopened", { body: await page.screenshot(), contentType: "image/png" });
  await page.getByRole("button", { name: "Close and return to the map", exact: true }).click();
  await expect(page.getByRole("button", { name: "More drinks. Drink shown on the map: Soft drinks", exact: true })).toHaveCount(1);
});

test("generated Alcohol-free replaces the previous Gin refinement", async ({ page }, testInfo) => {
  const intent = await openPhonePlanner(page, "drink=gin&brand=sipsmith");
  await intent.getByRole("textbox", { name: "Where, how many, what budget", exact: true }).fill("Alcohol-free in Soho");
  const generatedResponse = page.waitForResponse((response) =>
    new URL(response.url()).pathname === "/api/plans/generate" && response.request().method() === "POST",
  );
  await intent.getByRole("button", { name: "Make a plan", exact: true }).click();
  const response = await generatedResponse;
  expect(response.status()).toBe(200);
  const body = await response.json() as { inferredContext: { zeroProof: boolean }; stops: Array<{ venueId: string }> };
  expect(body.inferredContext.zeroProof).toBe(true);
  expect(body.stops).toHaveLength(2);
  const route = page.locator(".mapDrawer.left .routePanel");
  await expect(route.locator(".routeList > li")).toHaveCount(2);
  await expect(page).toHaveURL(/[?&]drink=alcohol-free(?:&|$)/);
  expect(new URL(page.url()).searchParams.has("brand")).toBe(false);
  await expect(route.getByRole("heading", { name: "Alcohol-free plan", exact: true })).toBeVisible();
  await expect(route.locator(".routeMetrics")).toContainText("Not recorded");
  await expect(route.getByRole("button", { name: "Save as story", exact: true })).toHaveCount(0);
  for (const stop of await route.locator(".routeList > li > button").all()) {
    const widths = await stop.evaluate((button) => {
      const caption = button.querySelector("p")!;
      const range = document.createRange();
      range.selectNodeContents(caption);
      const bounds = button.getBoundingClientRect();
      const text = range.getBoundingClientRect();
      return { client: button.clientWidth, content: button.scrollWidth, left: bounds.left, right: bounds.right, textLeft: text.left, textRight: text.right };
    });
    expect(widths.content).toBeLessThanOrEqual(widths.client);
    expect(widths.textLeft).toBeGreaterThanOrEqual(widths.left);
    expect(widths.textRight).toBeLessThanOrEqual(widths.right);
  }
  await route.locator(".routeHeader").scrollIntoViewIfNeeded();
  await testInfo.attach("generated-alcohol-free-activation", { body: await page.screenshot(), contentType: "image/png" });
});


test("generated Beer clears the previous Gin brand and style", async ({ page }, testInfo) => {
  const intent = await openPhonePlanner(page, "drink=gin&brand=sipsmith&sub=gin-london-dry&alt=mocktail");
  await intent.getByRole("textbox", { name: "Where, how many, what budget", exact: true }).fill("Beer in Soho");
  const generatedResponse = page.waitForResponse((response) =>
    new URL(response.url()).pathname === "/api/plans/generate" && response.request().method() === "POST",
  );
  await intent.getByRole("button", { name: "Make a plan", exact: true }).click();
  const response = await generatedResponse;
  expect(response.status()).toBe(200);
  const body = await response.json() as { inferredContext: { drinkCategory: string }; stops: Array<{ venueId: string }> };
  expect(body.inferredContext.drinkCategory).toBe("beer");
  const route = page.locator(".mapDrawer.left .routePanel");
  await expect(route.locator(".routeList > li")).toHaveCount(2);
  await expect(page).not.toHaveURL(/[?&]drink=gin(?:&|$)/);
  const params = new URL(page.url()).searchParams;
  expect(params.get("drink")).toBeNull();
  expect(params.has("brand")).toBe(false);
  expect(params.has("sub")).toBe(false);
  await expect(route.getByRole("radio", { name: "Pint", exact: true })).toHaveAttribute("aria-checked", "true");
  await expect(route.getByRole("button", { name: "Save as story", exact: true })).toHaveCount(1);
  const calendar = page.waitForEvent("download");
  await route.getByRole("button", { name: "Add to calendar (.ics)", exact: true }).click();
  const download = await calendar;
  const contents = await readFile((await download.path())!, "utf8");
  expect(contents).toContain("pint stop");
  expect(contents).not.toContain("mocktail stop");
  await testInfo.attach("generated-beer-activation", { body: await page.screenshot(), contentType: "image/png" });
});


test("generated Cocktail uses the map's Cocktail filter policy", async ({ page }) => {
  const intent = await openPhonePlanner(page);
  await intent.getByRole("textbox", { name: "Where, how many, what budget", exact: true }).fill("Cocktails in Soho");
  const generatedResponse = page.waitForResponse((response) =>
    new URL(response.url()).pathname === "/api/plans/generate" && response.request().method() === "POST",
  );
  await intent.getByRole("button", { name: "Make a plan", exact: true }).click();
  const response = await generatedResponse;
  expect(response.status()).toBe(200);
  const body = await response.json() as { inferredContext: { drinkCategory: string } };
  expect(body.inferredContext.drinkCategory).toBe("cocktail");
  await expect(page).toHaveURL(/[?&]drink=cocktail(?:&|$)/);
  await page.getByRole("button", { name: "Close and return to the map", exact: true }).click();
  const filtersButton = page.getByRole("button", { name: /^Filters/ });
  await filtersButton.click();
  const sheet = page.locator('.mobileSheetPortal[data-sheet-kind="filters"]');
  await expect(sheet).toBeVisible();
  await sheet.getByRole("button", { name: "Cocktails", exact: true }).click();
  const drinkSheet = page.locator('.mobileSheetPortal[data-sheet-kind="drink"]');
  await expect(drinkSheet.getByRole("group", { name: "Drink prices shown on the map" }).getByRole("button", { name: "Cocktails", exact: true })).toHaveAttribute("aria-pressed", "true");
});

test("Top shelf Beer plan keeps its refinement and unknown money through share and reopen", async ({ page }, testInfo) => {
  await page.clock.install();
  await page.setViewportSize({ width: 1440, height: 900 });
  await dismissMapOnboarding(page);
  const stops = "venue-149rmv7,venue-1vle947";
  const response = await page.goto(`/map?drink=beer&topshelf=1&mode=build&pubs=${stops}`);
  expect(response?.status()).toBe(200);
  const toggle = page.getByRole("button", { name: /^(Plan a pub crawl|Close plan)$/ });
  const openPlanner = async () => {
    await expect(async () => {
      if (await toggle.getAttribute("aria-pressed") !== "true") await toggle.click();
      await expect(toggle).toHaveAttribute("aria-pressed", "true", { timeout: 1_000 });
    }).toPass({ timeout: 30_000 });
    await expectSoleDesktopDrawer(page, "planner");
  };
  const route = desktopPlannerDrawer(page).locator(".routePanel");
  const expectTopShelfPlan = async () => {
    await expect(route.locator(".routeList > li")).toHaveCount(2);
    await expect(route.getByRole("heading", { name: "Top shelf beer plan", exact: true })).toBeVisible();
    await expect(route.locator(".routeList > li").nth(0)).toContainText("Top shelf beer price unknown here. Ask at the bar.");
    await expect(route.locator(".routeList")).not.toContainText("AMSTEL");
    await expect(route.locator(".routeList")).not.toContainText("no Top shelf beer price");
    await expect(route.locator(".routeMetrics")).toContainText("Not recorded");
    await expect(route.locator(".routeMetrics")).toContainText("top shelf beer stops");
    await expect(route.locator(".routeMetrics")).not.toContainText("£6.15");
    await expect(route.getByRole("button", { name: "Save as story", exact: true })).toHaveCount(0);
  };
  await openPlanner();
  await expectTopShelfPlan();
  await route.locator(".routeHeader").scrollIntoViewIfNeeded();
  await testInfo.attach("top-shelf-plan", { body: await page.screenshot(), contentType: "image/png" });
  await route.getByRole("button", { name: "Start this crawl", exact: true }).click();
  const crawlProgress = route.getByTestId("crawl-progress");
  await crawlProgress.getByRole("button", { name: "Mark complete", exact: true }).click();
  await expect(
    crawlProgress.getByRole("status").filter({ hasText: /^Crawl complete: 2\/2 stops$/ }),
  ).toHaveText("Crawl complete: 2/2 stops");
  const shared = route.getByTestId("crawl-share-open");
  await expect(shared).toBeVisible();
  const sharedUrl = new URL((await shared.getAttribute("href"))!, page.url()).href;
  const params = new URL(sharedUrl).searchParams;
  expect(params.get("drink")).toBe("beer");
  expect(params.get("topshelf")).toBe("1");
  expect(params.get("pubs")).toBe(stops);
  const landed = page.waitForURL(sharedUrl);
  await shared.click();
  await landed;
  await page.reload();
  await openPlanner();
  await expectTopShelfPlan();
  await advanceUrlSync(page);
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await route.locator(".routeHeader").scrollIntoViewIfNeeded();
  const copyLink = route.getByRole("button", { name: "Copy a shareable link to this crawl", exact: true });
  await copyLink.click();
  await expect(copyLink).toHaveText("Copied");
  const copied = new URL(await page.evaluate(() => navigator.clipboard.readText()));
  expect(copied.searchParams.get("drink")).toBe("beer");
  expect(copied.searchParams.get("topshelf")).toBe("1");
  expect(copied.searchParams.get("pubs")).toBe(stops);
  await testInfo.attach("top-shelf-reopened", { body: await page.screenshot(), contentType: "image/png" });
});

test("phone planner refuses a Top shelf Beer default before requesting a generic plan", async ({ page }) => {
  let generationRequests = 0;
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/api/plans/generate" && request.method() === "POST") {
      generationRequests += 1;
    }
  });
  const intent = await openPhonePlanner(page, "drink=beer&topshelf=1");
  await intent.getByRole("textbox", { name: "Where, how many, what budget", exact: true }).fill("Soho");
  await intent.getByRole("button", { name: "Make a plan", exact: true }).click();
  await expect(intent.getByRole("alert")).toContainText(
    "The planner cannot match Top shelf beer yet. Turn off Top shelf on the map, or name a different drink.",
  );
  expect(generationRequests).toBe(0);
});

test("phone generation from the No-alcohol view stays zero-proof", async ({ page }) => {
  const intent = await openPhonePlanner(page, "experience=no-alcohol");
  await intent.getByRole("textbox", { name: "Where, how many, what budget", exact: true }).fill("Soho");
  const generatedResponse = page.waitForResponse((response) =>
    new URL(response.url()).pathname === "/api/plans/generate" && response.request().method() === "POST",
  );
  await intent.getByRole("button", { name: "Make a plan", exact: true }).click();
  const response = await generatedResponse;
  const sent = response.request().postDataJSON() as { context: Record<string, unknown> };
  expect(sent.context.zeroProof).toBe(true);
  expect(sent.context).not.toHaveProperty("drinkCategory");
  expect(response.status()).toBe(200);
  const body = await response.json() as { inferredContext: { zeroProof: boolean; drinkCategory: string | null } };
  expect(body.inferredContext.zeroProof).toBe(true);
  expect(body.inferredContext.drinkCategory).toBeNull();
  const route = page.locator(".mapDrawer.left .routePanel");
  await expect(route.locator(".routeList > li")).toHaveCount(2);
  await expect(page).toHaveURL(/[?&]drink=alcohol-free(?:&|$)/);
  await expect(route.getByRole("heading", { name: "Alcohol-free plan", exact: true })).toBeVisible();
  await expect(route.locator(".routeList")).not.toContainText("AMSTEL");
});

for (const generated of [
  { query: "Beer in Soho", category: "beer" },
  { query: "Gin in Soho", category: "gin" },
] as const) {
  test(`generated ${generated.category} keeps the saved favourite pint`, async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("pubmax:favoritePint:v1", "estrella"));
    const intent = await openPhonePlanner(page);
    await intent.getByRole("textbox", { name: "Where, how many, what budget", exact: true }).fill(generated.query);
    const generatedResponse = page.waitForResponse((response) =>
      new URL(response.url()).pathname === "/api/plans/generate" && response.request().method() === "POST",
    );
    await intent.getByRole("button", { name: "Make a plan", exact: true }).click();
    const response = await generatedResponse;
    expect(response.status()).toBe(200);
    const body = await response.json() as { inferredContext: { drinkCategory: string } };
    expect(body.inferredContext.drinkCategory).toBe(generated.category);
    const route = page.locator(".mapDrawer.left .routePanel");
    await expect(route.locator(".routeList > li")).toHaveCount(2);
    if (generated.category === "gin") {
      await expect(route.getByRole("heading", { name: "Gin plan", exact: true })).toBeVisible();
    } else {
      await expect(route.getByRole("radio", { name: "Pint", exact: true })).toHaveAttribute("aria-checked", "true");
    }
    expect(await page.evaluate(() => localStorage.getItem("pubmax:favoritePint:v1"))).toBe("estrella");
  });
}

test("London dry gin plan keeps its proper name in stop counts and the calendar", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await dismissMapOnboarding(page);
  const response = await page.goto("/map?drink=gin&sub=gin-london-dry&mode=build&pubs=venue-149rmv7,venue-1vle947");
  expect(response?.status()).toBe(200);
  const toggle = page.getByRole("button", { name: /^(Plan a pub crawl|Close plan)$/ });
  await expect(async () => {
    if (await toggle.getAttribute("aria-pressed") !== "true") await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "true", { timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  await expectSoleDesktopDrawer(page, "planner");
  const route = desktopPlannerDrawer(page).locator(".routePanel");
  await expect(route.locator(".routeList > li")).toHaveCount(2);
  await expect(route.getByRole("heading", { name: "London dry gin plan", exact: true })).toBeVisible();
  await expect(route.locator(".routeMetrics")).toContainText("London dry gin stops");
  await expect(route.locator(".routeMetrics")).not.toContainText("london dry gin");
  const calendar = page.waitForEvent("download");
  await route.getByRole("button", { name: "Add to calendar (.ics)", exact: true }).click();
  const contents = await readFile((await (await calendar).path())!, "utf8");
  expect(contents).toContain("SUMMARY:London dry gin plan");
  expect(contents).toContain("London dry gin stop");
  expect(contents).not.toContain("london dry gin stop");
});

for (const scenario of [
  { name: "Alcohol-free in the No alcohol view", query: "Alcohol-free in Soho", view: "No alcohol", drink: "alcohol-free", heading: "Alcohol-free plan", noun: "alcohol-free drink" },
  { name: "Wine in the Food view", query: "Soho", view: "Food", drink: "wine", heading: "Wine plan", noun: "wine" },
  { name: "Soft drinks in the Food view", query: "Soft drinks in Soho", view: "Food", drink: "soft-drink", heading: "Soft drinks plan", noun: "soft drink" },
  { name: "Soft drinks in the No alcohol view", query: "Soft drinks in Soho", view: "No alcohol", drink: "soft-drink", heading: "Soft drinks plan", noun: "soft drink" },
] as const) {
  test(`generated ${scenario.name} keeps its drink, report and Copy link`, async ({ page }, testInfo) => {
    // Local mocked boundary evidence: the keyless store holds no trusted report,
    // so the category index answers one corroborated report for the first stop.
    const reportedAt = Date.now() - 60 * 60 * 1000;
    let releaseStops!: (venueIds: string[]) => void;
    const stopsKnown = new Promise<string[]>((resolve) => { releaseStops = resolve; });
    await page.route(
      (url) => url.pathname === "/api/price-submit" && url.searchParams.get("drinkCategory") === scenario.drink,
      async (route) => {
        const [first] = await stopsKnown;
        await route.fulfill({
          json: { prices: [{ venueId: first, drinkCategory: scenario.drink, priceGbp: 4.6, submittedAt: reportedAt, corroborations: 2 }] },
        });
      },
    );
    const intent = await openPhonePlanner(page);
    await intent.getByRole("textbox", { name: "Where, how many, what budget", exact: true }).fill(scenario.query);
    const generatedResponse = page.waitForResponse((response) =>
      new URL(response.url()).pathname === "/api/plans/generate" && response.request().method() === "POST",
    );
    await intent.getByRole("button", { name: "Make a plan", exact: true }).click();
    const response = await generatedResponse;
    expect(response.status()).toBe(200);
    const body = await response.json() as { stops: Array<{ venueId: string }> };
    expect(body.stops).toHaveLength(2);
    const stops = body.stops.map((stop) => stop.venueId);
    releaseStops(stops);
    const route = page.locator(".mapDrawer.left .routePanel");
    const rows = route.locator(".routeList > li");
    await expect(rows).toHaveCount(2);
    await expect(route.getByRole("heading", { name: scenario.heading, exact: true })).toBeVisible();
    const reportedPrice = rows.first().locator("button p");
    const priceLabel = `${scenario.heading.replace(/ plan$/, "")} £4.60.`;
    await expect(reportedPrice).toHaveText(priceLabel);
    const names = [await rows.nth(0).locator("strong").innerText(), await rows.nth(1).locator("strong").innerText()];
    await page.getByRole("button", { name: "Close and return to the map", exact: true }).click();
    await page.getByRole("button", { name: /^Filters/ }).click();
    const sheet = page.locator('.mobileSheetPortal[data-sheet-kind="filters"]');
    await openMobileFilterRefinements(sheet);
    const view = sheet.getByRole("group", { name: "Map view" }).getByRole("button", { name: scenario.view, exact: true });
    await view.click();
    await expect(view).toHaveAttribute("aria-pressed", "true");
    await sheet.getByRole("button", { name: "Close Prices and places", exact: true }).click();
    await expect(sheet).toHaveCount(0);
    await openPhonePlanFromLayers(page, "Edit active 2-stop plan", route);
    await expect(route.getByRole("heading", { name: scenario.heading, exact: true })).toBeVisible();
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0)).toContainText(names[0]!);
    await expect(rows.nth(1)).toContainText(names[1]!);
    await expect(reportedPrice).toHaveText(priceLabel);
    await expect(rows.nth(1)).toContainText(drinkLensUnknownRowLabel(scenario.noun, "ready"));
    await expect(route.locator(".routeMetrics")).toContainText("£4.60");
    await expect(route.locator(".routeMetrics")).toContainText("known subtotal · 1 of 2 stops priced");
    await expect(route.locator(".routeMetrics")).not.toContainText("estimated round");
    await expect(route).not.toContainText("pint stop");
    await expect(route.locator(".routeList")).not.toContainText("AMSTEL");
    await expect(route.getByRole("button", { name: "Save as story", exact: true })).toHaveCount(0);
    await route.locator(".routeHeader").scrollIntoViewIfNeeded();
    await testInfo.attach("generated-drink-other-view", { body: await page.screenshot(), contentType: "image/png" });
    const calendar = page.waitForEvent("download");
    await route.getByRole("button", { name: "Add to calendar (.ics)", exact: true }).click();
    const contents = await readFile((await (await calendar).path())!, "utf8");
    expect(contents).toContain(`SUMMARY:${scenario.heading}`);
    expect(contents).not.toContain("pint stop");
    await expect(page).toHaveURL((url) => !url.searchParams.has("drink") && url.searchParams.get("pubs") === stops.join(","));
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    const copyLink = route.getByRole("button", { name: "Copy a shareable link to this crawl", exact: true });
    await copyLink.click();
    await expect(copyLink).toHaveText("Copied");
    const copied = new URL(await page.evaluate(() => navigator.clipboard.readText()));
    await testInfo.attach("copied-link", { body: copied.href, contentType: "text/plain" });
    expect(copied.searchParams.get("drink")).toBe(scenario.drink);
    expect(copied.searchParams.get("pubs")).toBe(stops.join(","));
    await route.getByRole("button", { name: "Start this crawl", exact: true }).click();
    const progress = route.getByTestId("crawl-progress");
    await progress.getByRole("button", { name: "Mark complete", exact: true }).click();
    await expect(progress.getByRole("status").filter({ hasText: /^Crawl complete: 2\/2 stops$/ })).toHaveText("Crawl complete: 2/2 stops");
    const params = new URL((await route.getByTestId("crawl-share-open").getAttribute("href"))!, "http://localhost").searchParams;
    expect(params.get("drink")).toBe(scenario.drink);
    expect(params.get("pubs")).toBe(stops.join(","));
    expect((await page.goto(copied.href))?.status()).toBe(200);
    await page.reload();
    expect(new URL(page.url()).searchParams.get("drink")).toBe(scenario.drink);
    await openPhonePlanFromLayers(page, "Edit active 2-stop plan", route);
    await expect(route.getByRole("heading", { name: scenario.heading, exact: true })).toBeVisible();
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0)).toContainText(names[0]!);
    await expect(rows.nth(1)).toContainText(names[1]!);
    await expect(reportedPrice).toHaveText(priceLabel);
    await testInfo.attach("copied-link-reopened", { body: await page.screenshot(), contentType: "image/png" });
  });
}
