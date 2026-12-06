import { expect, test } from "@playwright/test";

import { PHONE_NAV_ITEMS } from "@/components/nav/navigationModel";
import { NATIVE_FIRST_RUN_HANDOFF_KEY } from "@/lib/nativeFirstRun";

import { installNativeShell } from "./helpers/nativeShell";
import { ACCOUNTS, installAuthDoubles, seedSignedIn, signInForPlanner } from "./helpers/authDoubles";
import { expectMobileMapShellReady, mobileMapShellControl } from "./helpers/mobileMapShell";

const CORE_ROUTES = [
  "/tonight", "/places", "/plan", "/u/qa_android",
  "/map", "/near", "/wall", "/pal/chat", "/moment",
] as const;

test.use({
  serviceWorkers: "block", isMobile: true, hasTouch: true,
  launchOptions: { args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] },
});
test.setTimeout(90_000);
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("pubmax-tour-v2-done", "1");
    localStorage.setItem("pubmax-tour-v1-done", "1");
    localStorage.setItem("pubmaxx:analytics-consent:v1", "denied");
    localStorage.setItem("pubmax:map-first-visit-arrival:v1", "dismissed");
    sessionStorage.setItem("pubmax:map-first-visit-arrival:v1", "dismissed");
  });
});

for (const scale of [1.3, 1.5, 2]) {
  for (const route of CORE_ROUTES) {
    test(`Android ${scale}x text keeps ${route} inside the phone`, async ({ page }) => {
      await page.setViewportSize({ width: 412, height: 840 });
      await installNativeShell(page, "android");
      await page.addInitScript((fontScale) => {
        document.documentElement.style.fontSize = `${fontScale * 100}%`;
        document.documentElement.setAttribute("data-text-scale", "large");
        localStorage.setItem("pubmax-tour-v2-done", "1");
        localStorage.setItem("pubmaxx:analytics-consent:v1", "denied");
        localStorage.setItem("pubmax:map-first-visit-arrival:v1", "dismissed");
        sessionStorage.setItem("pubmax:map-first-visit-arrival:v1", "dismissed");
      }, scale);
      // Vibes and the planner need a claimed account. Every other route keeps the stranger.
      if (route === "/tonight") {
        await installAuthDoubles(page);
        await seedSignedIn(page, "A");
      }
      if (route === "/plan") await signInForPlanner(page);
      await page.goto(route);
      await expect(page.locator("html")).toHaveAttribute("data-native-shell", "android");
      await expect(page.locator(".mobileTabBar")).toBeVisible();
      if (route === "/tonight") await expect(page.getByTestId("tonight-screen")).toBeVisible();
      if (route === "/plan") await expect(page.getByRole("heading", { level: 1, name: "Plan a pub crawl" })).toBeVisible();
      if (route === "/map") {
        await expectMobileMapShellReady(page, 60_000);
      }
      await page.evaluate((fontScale) => {
        document.documentElement.style.fontSize = `${fontScale * 100}%`;
        document.documentElement.setAttribute("data-text-scale", "large");
      }, scale);
      await page.evaluate(() => document.fonts.ready);
      const geometry = await page.evaluate(() => ({
        font: parseFloat(getComputedStyle(document.documentElement).fontSize),
        viewport: innerWidth,
        document: document.documentElement.scrollWidth,
        body: document.body.scrollWidth,
      }));
      expect(geometry.font).toBeCloseTo(16 * scale);
      expect(geometry.viewport).toBe(412);
      expect(geometry.document, `document width on ${route}`).toBeLessThanOrEqual(413);
      expect(geometry.body, `body width on ${route}`).toBeLessThanOrEqual(413);
    });
  }
}

for (const scale of [1.3, 1.5, 2]) {
  test(`Android ${scale}x text keeps day words and the photo size whole`, async ({ page }) => {
    await page.setViewportSize({ width: 412, height: 840 });
    await installNativeShell(page, "android");
    await page.addInitScript((fontScale) => {
      document.documentElement.style.fontSize = `${fontScale * 100}%`;
      document.documentElement.setAttribute("data-text-scale", "large");
    }, scale);
    const applyScale = async () => {
      await page.evaluate((fontScale) => {
        document.documentElement.style.fontSize = `${fontScale * 100}%`;
        document.documentElement.setAttribute("data-text-scale", "large");
      }, scale);
      await page.evaluate(() => document.fonts.ready);
    };
    // Vibes needs a claimed account.
    await installAuthDoubles(page);
    await seedSignedIn(page, "A");
    // /out folded into /tonight, whose later-listings switch carries the day chips.
    await page.goto("/tonight");
    await expect(page.locator(".outDayChip")).toHaveCount(2);
    await applyScale();
    const chips = await page.locator(".outDayChip").evaluateAll((elements) => elements.map((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      const lines = new Set([...range.getClientRects()].map((box) => Math.round(box.top))).size;
      return { text: element.textContent, lines };
    }));
    for (const chip of chips) expect(chip, chip.text ?? "").toMatchObject({ lines: 1 });

    await page.goto("/moment");
    const hint = page.locator(".momentMediaPickerLine").filter({ hasText: "MB" });
    await expect(hint).toHaveCount(1);
    await applyScale();
    const figure = await hint.evaluate((element) => {
      const lineCount = (range: Range) => new Set([...range.getClientRects()].map((box) => Math.round(box.top))).size;
      const whole = document.createRange();
      whole.selectNodeContents(element);
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const match = /\d+(?:\.\d)?\s*MB/.exec(node.textContent ?? "");
        if (!match) continue;
        const range = document.createRange();
        range.setStart(node, match.index);
        range.setEnd(node, match.index + match[0].length);
        return { text: match[0], lines: lineCount(range), hintLines: lineCount(whole) };
      }
      return null;
    });
    expect(figure).toMatchObject({ text: "4\u00a0MB", lines: 1 });
    if (scale === 2) expect(figure!.hintLines).toBeGreaterThan(1);
  });
}

for (const platform of ["android", "ios"] as const) {
  for (const scale of [1.3, 1.5, 2]) {
    test(`${platform} signed-out header icons scale together at ${scale}x text`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: platform === "android" ? 412 : 390, height: 844 });
      await installNativeShell(page, platform);
      await installAuthDoubles(page);
      await page.goto("/places");
      await expect(page.locator("html")).toHaveAttribute("data-native-shell", platform);
      const header = page.locator(".siteNavBar");
      await expect(header.getByRole("link", { name: "Sign in", exact: true })).toBeVisible();
      await expect(header.locator('[data-auth-resolved="true"]')).toBeVisible();
      await page.evaluate((fontScale) => {
        document.documentElement.style.fontSize = `${fontScale * 100}%`;
        document.documentElement.setAttribute("data-text-scale", "large");
      }, scale);
      await page.evaluate(() => document.fonts.ready);
      const screenshot = testInfo.outputPath("signed-out-header.png");
      await header.screenshot({ path: screenshot });
      await testInfo.attach("signed-out header", { path: screenshot, contentType: "image/png" });
      const icons = header.locator(".authCompactTrigger svg:visible");
      await expect(icons).toHaveCount(1);
      for (const size of await icons.evaluateAll((elements) => elements.map((element) => {
        const box = element.getBoundingClientRect();
        return { width: box.width, height: box.height };
      }))) {
        expect(size.width).toBeCloseTo(20 * scale);
        expect(size.height).toBeCloseTo(20 * scale);
      }
    });
  }

  for (const scale of [1.3, 1.5, 2]) {
    test(`${platform} owner profile reflows at ${scale}x text`, async ({ page }) => {
      const width = platform === "android" ? 412 : 390;
      await page.setViewportSize({ width, height: 844 });
      await installNativeShell(page, platform);
      await page.addInitScript(() => {
        document.documentElement.style.fontSize = "200%";
        document.documentElement.setAttribute("data-text-scale", "large");
        localStorage.setItem("pubmax-tour-v2-done", "1");
        localStorage.setItem("pubmaxx:analytics-consent:v1", "denied");
      });
      await installAuthDoubles(page);
      await seedSignedIn(page, "A");
      await page.goto(`/u/${ACCOUNTS.A.handle}`);
      await expect(page.locator(".youProfileIdentity")).toBeVisible();
      await page.evaluate((fontScale) => {
        document.documentElement.style.fontSize = `${fontScale * 100}%`;
        document.documentElement.setAttribute("data-text-scale", "large");
      }, scale);
      await page.evaluate(() => document.fonts.ready);
      const geometry = await page.evaluate(() => ({
        viewport: innerWidth,
        document: document.documentElement.scrollWidth,
        body: document.body.scrollWidth,
        actions: [...document.querySelectorAll(".youProfileIdentity .profileActions > *")]
          .map((element) => {
            const box = element.getBoundingClientRect();
            return { left: box.left, right: box.right, width: box.width, height: box.height };
          }),
        stats: [...document.querySelectorAll(".youProfileIdentity .profileStat")]
          .map((element) => element.getBoundingClientRect().right),
      }));
      expect(geometry.viewport).toBe(width);
      expect(geometry.document).toBeLessThanOrEqual(width + 1);
      expect(geometry.body).toBeLessThanOrEqual(width + 1);
      expect(geometry.actions).toHaveLength(3);
      for (const box of geometry.actions) {
        expect(box.left).toBeGreaterThanOrEqual(0);
        expect(box.right).toBeLessThanOrEqual(width + 1);
        expect(box.height).toBeGreaterThanOrEqual(44);
      }
      for (const right of geometry.stats) expect(right).toBeLessThanOrEqual(width + 1);
    });
  }
}

// Five dock doors at the narrowest phone we support, at a large OS text size
// (captain, 16 Oct 2026: Social is a main tab). The bar keeps its shape and
// drops its words at that size (mobileNav.css), so no word can be cut short,
// every door keeps a 44px square and the accessible name stays on the link.
test("320px large text: three dock tabs keep 44px targets and lose no name", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto("/tonight");
  const dock = page.getByRole("navigation", { name: "Primary" });
  await expect(dock).toBeVisible();
  await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
  await expect(page.locator("html")).toHaveAttribute("data-text-scale", "large");
  const tabs = dock.locator(".mobileTab");
  await expect(tabs).toHaveCount(3);
  expect(
    await tabs.evaluateAll((links) => links.map((link) => link.getAttribute("aria-label"))),
  ).toEqual(["Explore", "Vibes", "Social"]);
  await expect(dock.locator(".mobileTabLabel:visible")).toHaveCount(0);
  for (const box of await tabs.evaluateAll((links) => links.map((link) => {
    const rect = link.getBoundingClientRect();
    return { width: rect.width, height: rect.height, right: rect.right };
  }))) {
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.right).toBeLessThanOrEqual(320);
  }
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
});

test("Android chrome and checkbox labels have 48px touch targets", async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 840 });
  await installNativeShell(page, "android");
  await installAuthDoubles(page);
  await seedSignedIn(page, "A");
  await page.goto("/places");
  await expect(page.locator("html")).toHaveAttribute("data-native-shell", "android");
  const controls = page.locator(".siteNavBar .siteNavBell:visible, .siteNavBar .authCompactTrigger:visible, .mobileTabBar .mobileTab:visible");
  // The bell, the account trigger and each phone tab.
  await expect(controls).toHaveCount(2 + PHONE_NAV_ITEMS.length);
  for (const box of await controls.evaluateAll((elements) => elements.map((element) => {
    const box = element.getBoundingClientRect();
    return { width: box.width, height: box.height };
  }))) {
    expect(box.width).toBeGreaterThanOrEqual(48);
    expect(box.height).toBeGreaterThanOrEqual(48);
  }
  await page.goto("/map");
  const filters = await mobileMapShellControl(page, "filters", 60_000);
  await expect(filters).toBeVisible();
  await expect(async () => {
    const box = await filters.boundingBox();
    expect(box!.width).toBeGreaterThanOrEqual(48);
    expect(box!.height).toBeGreaterThanOrEqual(48);
    await page.touchscreen.tap(box!.x + box!.width / 2, box!.y + box!.height / 2);
    await expect(page.locator('.mobileSheetPortal[data-sheet-kind="filters"]')).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 20_000 });
  const refinements = page.locator(".mobileFilterDisclosure");
  if (await refinements.getAttribute("open") === null) await refinements.locator(":scope > summary").click();
  const saved = page.locator(".mobileMapSavedOnly label");
  const box = await saved.boundingBox();
  expect(box!.height).toBeGreaterThanOrEqual(48);
  await saved.click();
  await expect(saved.locator("input")).toBeChecked();

  await page.goto("/pal");
  await expect(async () => {
    const welcome = page.getByRole("button", { name: "Meet your Pub Pal" });
    if (await welcome.isVisible()) await welcome.click();
    await expect(page.getByRole("heading", { name: "Choose your Pub Pal" })).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 20_000 });
  const species = page.getByRole("button", { name: /^Greyhound/ });
  const speciesBox = await species.boundingBox();
  expect(speciesBox!.width).toBeGreaterThanOrEqual(48);
  expect(speciesBox!.height).toBeGreaterThanOrEqual(48);
  await species.click();
  await expect(species).toHaveAttribute("aria-pressed", "true");
});

for (const route of ["/map", "/pubs", "/discover", "/pint-index", "/onboarding"]) {
  test(`Android readable small text on ${route}`, async ({ page }) => {
    await page.setViewportSize({ width: 412, height: 840 });
    await installNativeShell(page, "android");
    if (route === "/onboarding") {
      await page.addInitScript((key) => {
        sessionStorage.setItem(key, String(Date.now()));
      }, NATIVE_FIRST_RUN_HANDOFF_KEY);
    }
    // Discover needs a claimed account. Every other route keeps the stranger.
    if (route === "/discover") {
      await installAuthDoubles(page);
      await seedSignedIn(page, "A");
    }
    await page.goto(route);
    await expect(page.locator("html")).toHaveAttribute("data-native-shell", "android");
    if (route === "/discover") {
      await expect(page).toHaveURL(/\/social\?tab=discover$/);
      await expect(page.getByRole("heading", { name: "Pubs and pints", exact: true })).toBeVisible();
    } else {
      await expect(page).toHaveURL(new RegExp(`${route}$`));
    }
    if (route === "/onboarding") {
      await expect(page.getByRole("heading", { name: "London is ready." })).toBeVisible();
    }
    if (route === "/map") {
      await expectMobileMapShellReady(page, 60_000);
    }
    await page.evaluate(() => document.fonts.ready);
    const unreadable = await page.evaluate(() => [...document.querySelectorAll("body *")]
      .filter((element) => {
        const box = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        return box.width > 0 && box.height > 0 && style.visibility !== "hidden" &&
          [...element.childNodes].some((node) => node.nodeType === 3 && node.textContent?.trim()) &&
          parseFloat(style.fontSize) < 11;
      })
      .map((element) => ({ class: element.className.toString(), text: element.textContent?.slice(0, 50), font: getComputedStyle(element).fontSize })));
    expect(unreadable).toEqual([]);
  });
}
