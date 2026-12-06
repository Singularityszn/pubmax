import { type Locator, type Page } from "@playwright/test";
import { expect, test } from "./helpers/ownClientIp";

import { describeFirstQuery, openPlanSuggestions, sortDescribeFirst } from "./helpers/planDescribeFirst";
import { installAuthDoubles, seedSignedIn } from "./helpers/authDoubles";
import { readCamera } from "./helpers/mapCameraProbe";
import { installDeterministicMapBasemap } from "./helpers/mapNetworkFixtures";
import { installNativeShell } from "./helpers/nativeShell";

const MOBILE_VIEWPORT = { width: 390, height: 844 };

async function expectNoHorizontalOverflow(page: Page) {
  await expect
    .poll(async () =>
      page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth),
    )
    .toBeLessThanOrEqual(1);
}

async function expectTouchHeight(locator: Locator, minHeight = 44) {
  await expect(locator).toBeVisible();
  await expect
    .poll(async () => (await locator.boundingBox())?.height ?? 0)
    .toBeGreaterThanOrEqual(minHeight);
}

test("mobile Plan flow stays tappable and usable at 390px", async ({ page }) => {
  await page.setViewportSize(MOBILE_VIEWPORT);
  await installAuthDoubles(page);
  await seedSignedIn(page, "A");
  await page.addInitScript(() => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
  });

  const response = await page.goto("/plan");
  expect(response?.status()).toBe(200);

  await expect(page.getByRole("heading", { name: "Plan a pub crawl" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  // This test exercises the full composer (its own template chips, editable
  // context fields), which needs the wizard's own "Describe instead" skip,
  // not the describe-first entry surface's own free-text field.
  await openPlanSuggestions(page);
  await page.getByRole("button", { name: "Step by step" }).click();
  await page.getByRole("button", { name: "Describe instead" }).click();
  await expectTouchHeight(page.getByRole("textbox", { name: "Where, how many, what budget" }));
  await expectTouchHeight(page.getByRole("button", { name: "Make a plan" }));
  await expectNoHorizontalOverflow(page);

  const templateChips = page.locator(".planComposer__template");
  await expect(templateChips.first()).toBeVisible();
  const templateCount = await templateChips.count();
  expect(templateCount).toBeGreaterThan(0);
  for (let index = 0; index < templateCount; index += 1) {
    await expectTouchHeight(templateChips.nth(index));
  }

  await page.getByRole("button", { name: "Watch the match" }).click();
  await expect(page.getByLabel("Where, how many, what budget")).toHaveValue("pubs screening live sport tonight in Clapham");
  await expectNoHorizontalOverflow(page);

  await page.getByLabel("Where, how many, what budget").fill("Quiet in Clapham for 4, not pricey");
  await page.getByRole("button", { name: "Make a plan" }).click();

  await expect(page.locator("#plan-concierge-status")).toContainText("stops we can stand behind");
  // The route is the page. Every setting is one tap away, in the Tune details sheet.
  await expect(page.locator(".planComposer__context")).toHaveCount(0);
  await page.getByRole("button", { name: "Tune details" }).click();
  await expect(page.getByRole("combobox", { name: "Area" })).toHaveValue("clapham");
  await expect(page.getByRole("spinbutton", { name: "People" })).toHaveValue("4");

  const contextControls = page.locator(".planComposer__context label");
  const contextControlCount = await contextControls.count();
  expect(contextControlCount).toBe(8);
  for (let index = 0; index < contextControlCount; index += 1) {
    await expectTouchHeight(contextControls.nth(index));
  }
  const editableContextControls = page.locator(".planComposer__context select, .planComposer__context input");
  const editableContextControlCount = await editableContextControls.count();
  expect(editableContextControlCount).toBe(8);
  for (let index = 0; index < editableContextControlCount; index += 1) {
    await expectTouchHeight(editableContextControls.nth(index));
  }
  for (const name of ["Budget", "Drinks", "Time", "Group"]) {
    const control = page.getByRole("combobox", { name });
    await expect(control).toBeVisible();
    const legible = await control.evaluate((element) => {
      const select = element as HTMLSelectElement;
      const label = select.closest("label");
      if (!label) return { ok: false, reason: "no label" };
      const option = select.selectedOptions[0]?.text ?? "";
      const selectBox = select.getBoundingClientRect();
      const labelBox = label.getBoundingClientRect();
      const textFits = select.scrollWidth <= select.clientWidth + 1;
      const insideLabel = selectBox.right <= labelBox.right - 2;
      return { ok: textFits && insideLabel && option.length > 0, option, textFits, insideLabel };
    });
    expect(legible.ok, `${name} pill shows "${legible.option}" without clipping`).toBe(true);
  }
  const maxEach = page.getByRole("spinbutton", { name: "Max per person" });
  await expect(maxEach).toBeVisible();
  await expect(maxEach).toBeEditable();
  const maxEachBox = await maxEach.boundingBox();
  expect(maxEachBox).not.toBeNull();
  expect(maxEachBox!.width).toBeGreaterThanOrEqual(44);
  // Not Time: any Time choice asks for listed hours at every stop, and only the
  // Wetherspoon directory lists hours, so Clapham refuses a timed route at any hour.
  await page.getByRole("combobox", { name: "Group" }).selectOption("work");
  await page.getByRole("spinbutton", { name: "People" }).fill("5");
  await expect(page.getByRole("combobox", { name: "Group" })).toHaveValue("work");
  await expect(page.getByRole("spinbutton", { name: "People" })).toHaveValue("5");
  await page.keyboard.press("Escape");
  const regenerateRoute = page.getByRole("button", { name: "Regenerate route" });
  await expectTouchHeight(regenerateRoute);
  await regenerateRoute.click();
  await expect(page.locator("#plan-route-status")).toContainText("Route refreshed");

  await expectNoHorizontalOverflow(page);

  await expectTouchHeight(page.locator(".planStop__surface").first());
  await expectTouchHeight(page.getByRole("button", { name: /^Swap stop 1/ }));
  await expectTouchHeight(page.getByRole("button", { name: "Remove stop 1" }));
  await page.getByRole("button", { name: "Add more pubs" }).click();
  await expectTouchHeight(page.getByRole("button", { name: "Add another stop" }));
  await expectTouchHeight(page.getByRole("button", { name: "Lock it in" }), 48);

  // THE ANSWER IS REACHABLE. PlanAstra measured this primary roughly 40%
  // under the tab bar at 390, with the floating create action over its right
  // edge. Height alone never said so: the control was the right size and in
  // the wrong place, so the assertion is whether a thumb landing on its centre
  // reaches it.
  const lockIn = page.getByRole("button", { name: "Lock it in" });
  await expect(lockIn).toBeInViewport({ ratio: 0.99 });
  const lockOwner = await lockIn.evaluate((button) => {
    const rect = button.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
    if (!hit) return "nothing";
    if (hit === button || button.contains(hit)) return "lock";
    if (hit.closest(".mobileTabBar")) return "tab bar";
    return hit.tagName.toLowerCase();
  });
  expect(lockOwner).toBe("lock");

  // ONE PAINTED PRIMARY. With a route on the page the concierge control keeps
  // its place and its size and says what it now does, without a second coral
  // fill competing with the action above.
  await page.getByRole("button", { name: "Tune details" }).click();
  const resort = page.getByRole("button", { name: "Plan it again" });
  await expect(resort).toBeVisible();
  await expect(page.getByRole("button", { name: "Make a plan" })).toHaveCount(0);
  const fills = await page.evaluate(() => {
    const paint = (selector: string) => {
      const element = document.querySelector(selector);
      return element ? getComputedStyle(element).backgroundColor : null;
    };
    return {
      lock: paint(".planComposer__submit"),
      resort: paint(".planComposer__resort"),
    };
  });
  expect(fills.resort).toBe("rgba(0, 0, 0, 0)");
  expect(fills.lock).not.toBe("rgba(0, 0, 0, 0)");
  await page.keyboard.press("Escape");

  // The first tab stop is a tab stop, not a box in the middle of the form.
  // A transformed ancestor turned the old translate-away into a few pixels.
  const skipLink = page.locator(".skipLink");
  await expect(skipLink).toHaveCount(1);
  const skipBox = await skipLink.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return { width: rect.width, height: rect.height };
  });
  expect(skipBox.width).toBeLessThanOrEqual(1);
  expect(skipBox.height).toBeLessThanOrEqual(1);
  await skipLink.focus();
  await expect(skipLink).toBeInViewport({ ratio: 0.99 });

  await page.getByLabel("Your name").fill("Terra");
  await page.getByRole("button", { name: "Lock it in" }).click();

  // Lock lands on the plan page at its share step (#share since #816).
  await expect(page).toHaveURL(/\/plan\/[0-9a-f-]{36}(#share)?$/);
  await expect(page.getByRole("heading", { name: /Who.s in/ })).toBeVisible();
  await expect(page.locator("#crew").getByText("Terra", { exact: true })).toBeVisible();
  await expectTouchHeight(page.getByRole("button", { name: "In", exact: true }));
  await expectTouchHeight(page.getByRole("button", { name: "On the way", exact: true }));
  await expectNoHorizontalOverflow(page);
});

const BUDGET_PLAN_CASES = [
  { viewport: MOBILE_VIEWPORT, submit: "click" },
  { viewport: MOBILE_VIEWPORT, submit: "Enter" },
  { viewport: { width: 768, height: 1024 }, submit: "click" },
  { viewport: { width: 1440, height: 900 }, submit: "click" },
  { viewport: { width: 1440, height: 900 }, submit: "Enter" },
] as const;

for (const { viewport, submit } of BUDGET_PLAN_CASES) {
  test(`budget Plan shows each stop once and keeps save in reach at ${viewport.width}px after ${submit}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto("/plan");
    if (submit === "click") {
      await sortDescribeFirst(page, "Camden 3 pubs budget £20");
    } else {
      await openPlanSuggestions(page);
      await describeFirstQuery(page).fill("Camden 3 pubs budget £20");
      await describeFirstQuery(page).press("Enter");
    }
    await expect(page.locator("#plan-concierge-status")).toContainText("stops we can stand behind");
    const stops = page.locator(".planStop__surface");
    await expect(stops).toHaveCount(3);
    await expect(page.locator(".planBudgetLedger")).toBeVisible();
    const firstName = await stops.first().locator("a").first().innerText();
    await expect(page.locator(".planBudgetLedger").getByText(firstName)).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Lock it in" })).toBeInViewport({ ratio: 0.99 });
  });
}


for (const platform of ["ios", "android"] as const) {
  test(`native ${platform} planner can browse the map twice and retain its request`, async ({ page, context }, testInfo) => {
    await page.setViewportSize(MOBILE_VIEWPORT);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await installNativeShell(page, platform);
    await installDeterministicMapBasemap(page);
    await page.addInitScript((theme) => {
      localStorage.setItem("pubmax-theme", theme);
      localStorage.setItem("pubmax-tour-v2-done", "1");
      localStorage.setItem("pubmaxx:analytics-consent:v1", "denied");
    }, platform === "ios" ? "light" : "dark");
    await page.route("**/api/plans/generate", (route) => route.request().method() === "POST"
      ? route.fulfill({ status: 422, json: { error: { message: "Choose a different area." } } })
      : route.fallback());

    await page.goto("/map?plan=1");
    const url = page.url();
    const portal = page.locator('.mobileSheetPortal[data-sheet-kind="planner"]');
    const sheet = portal.locator(".mobileSharedSheet");
    const form = portal.locator(".mobilePlannerIntent");
    const query = form.locator("#mobile-plan-query");
    const expand = portal.getByRole("button", { name: "Expand sheet" });
    await query.fill("Quiet in Soho");
    await form.getByRole("spinbutton", { name: "People" }).fill("5");
    await form.getByRole("button", { name: "Make a plan" }).click();
    const browse = form.getByRole("link", { name: "Browse pubs on the map" });
    await browse.click();

    await expect(sheet).toHaveClass(/sheet-peek/);
    await expect(sheet).toHaveAttribute("data-sheet-motion", "idle");
    await expect(expand).toBeFocused();
    await expect(expand).toBeInViewport({ ratio: 1 });
    await expect(portal).toHaveAttribute("data-map-interactive", "true");
    await expect.poll(async () => (await readCamera(page)).moving).toBe(false);
    const initial = await readCamera(page);
    await page.mouse.move(162, 340);
    await page.mouse.down();
    await page.mouse.move(270, 340, { steps: 10 });
    await page.mouse.up();
    await expect.poll(async () => {
      const { center } = await readCamera(page);
      return Math.hypot(center[0] - initial.center[0], center[1] - initial.center[1]);
    }).toBeGreaterThan(0.001);

    await expand.click();
    await expect(sheet).toHaveClass(/sheet-full/);
    await expect(query).toHaveValue("Quiet in Soho");
    await expect(form.getByRole("spinbutton", { name: "People" })).toHaveValue("5");
    await browse.click();
    await expect(sheet).toHaveClass(/sheet-peek/);
    await expect(sheet).toHaveAttribute("data-sheet-motion", "idle");
    await expect(expand).toBeFocused();
    expect(page.url()).toBe(url);
    expect(context.pages()).toHaveLength(1);
    await page.screenshot({ path: testInfo.outputPath("planner-map-recovery.png"), animations: "disabled" });
  });
}
