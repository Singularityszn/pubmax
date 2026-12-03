import { expect, test } from "@playwright/test";

import { NATIVE_FIRST_RUN_HANDOFF_KEY } from "@/lib/nativeFirstRun";

import { installNativeShell } from "./helpers/nativeShell";
import { ACCOUNTS, installAuthDoubles, seedSignedIn } from "./helpers/authDoubles";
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
  test(`Android ${scale}x native text zoom keeps map figures inside their badges`, async ({ page }) => {
    await page.setViewportSize({ width: 412, height: 840 });
    await installNativeShell(page, "android");
    await page.route("**/api/citymcp/status", (route) => route.fulfill({
      json: {
        signals: [{ headline: "Transport update", kind: "transport" }],
        // The map-edge badge counts only urgent tube lines (lib/mapChromeTiers.ts
        // isUrgentTubeStatus); routine updates stay in the sheet.
        tubeLines: [{ line: "Weaver", status: "Part Suspended" }],
      },
    }));
    await page.goto("/map");
    await expect(page.locator("html")).toHaveAttribute("data-native-shell", "android");
    const badges = (await mobileMapShellControl(page, "tfl")).locator(".mobileMapCornerBadge");
    await expect(badges).toHaveCount(1);
    for (const badge of await badges.all()) await expect(badge).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    const geometry = await badges.evaluateAll((elements, fontScale) => elements.map((element) => {
      const badge = element as HTMLElement;
      const style = getComputedStyle(badge);
      // Chromium has no WebView text zoom. Enlarge text alone, leaving rem
      // geometry unchanged, as Android does with the system font setting.
      badge.style.fontSize = `${parseFloat(style.fontSize) * fontScale}px`;
      if (style.lineHeight !== "normal") {
        badge.style.lineHeight = `${parseFloat(style.lineHeight) * fontScale}px`;
      }
      const range = document.createRange();
      range.selectNodeContents(badge);
      const box = badge.getBoundingClientRect();
      const text = range.getBoundingClientRect();
      return {
        label: badge.className, font: parseFloat(getComputedStyle(badge).fontSize),
        top: box.top, bottom: box.bottom, left: box.left, right: box.right,
        textTop: text.top, textBottom: text.bottom, textLeft: text.left, textRight: text.right,
      };
    }), scale);
    for (const box of geometry) {
      expect(box.font, box.label).toBeCloseTo(12 * scale);
      expect(box.textTop, box.label).toBeGreaterThanOrEqual(box.top - 1);
      expect(box.textBottom, box.label).toBeLessThanOrEqual(box.bottom + 1);
      expect(box.textLeft, box.label).toBeGreaterThanOrEqual(box.left - 1);
      expect(box.textRight, box.label).toBeLessThanOrEqual(box.right + 1);
    }
  });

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
      // Vibes needs a claimed account. Every other route keeps the stranger.
      if (route === "/tonight") {
        await installAuthDoubles(page);
        await seedSignedIn(page, "A");
      }
      await page.goto(route);
      await expect(page.locator("html")).toHaveAttribute("data-native-shell", "android");
      await expect(page.locator(".mobileTabBar")).toBeVisible();
      if (route === "/tonight") await expect(page.getByTestId("tonight-screen")).toBeVisible();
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

// The bottom card grows and reflows with its text. Android's root font models
// that zoom. Controls follow the rendered card rather than a fixed row height.
// The iOS shell enlarges text through -webkit-text-size-adjust with the root
// left at 16px. Its layout scale grows the card separately. Actual iOS startup
// and WebKit painting need native proof and are not modelled here.
test("Android font growth clears map controls after the card reflows", async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 840 });
  await installNativeShell(page, "android");
  await page.goto("/map");
  await expectMobileMapShellReady(page);
  await expect(page.locator(".mapPeek .mobilePlanActivation")).toBeVisible();
  await page.evaluate(() => {
    document.documentElement.style.fontSize = "100%";
    document.documentElement.setAttribute("data-text-scale", "large");
  });
  await page.evaluate(() => document.fonts.ready);
  const originalHeight = await page.locator(".mapPeek").evaluate((element) => element.getBoundingClientRect().height);
  await expect.poll(() => page.evaluate(() =>
    parseFloat(document.documentElement.style.getPropertyValue("--map-peek-rendered-h")),
  )).toBe(Math.ceil(originalHeight));

  const geometry = await page.evaluate(async () => {
    const root = document.documentElement;
    root.style.fontSize = "200%";
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    const card = document.querySelector(".mapPeek")!.getBoundingClientRect();
    return {
      font: parseFloat(getComputedStyle(root).fontSize),
      measured: root.style.getPropertyValue("--map-peek-rendered-h"),
      height: card.height,
      controls: [".mobileMapLocateFab", ".mobileMapPalDoor", ".palSummon", ".palVoiceBar"].flatMap((selector) => {
        const element = document.querySelector(selector);
        if (!element || getComputedStyle(element).visibility === "hidden") return [];
        const box = element.getBoundingClientRect();
        if (!box.width || !box.height) return [];
        return {
          selector,
          overlap: card.left < box.right && box.left < card.right
            && card.top < box.bottom && box.top < card.bottom,
        };
      }),
    };
  });
  expect(geometry.font).toBe(32);
  expect(geometry.measured, "the measurement follows the reflowed card").toBe(`${Math.ceil(geometry.height)}px`);
  expect(geometry.height, "the card grows to contain enlarged text").toBeGreaterThan(originalHeight);
  expect(geometry.controls).toHaveLength(2);
  for (const control of geometry.controls) expect(control.overlap, control.selector).toBe(false);
});

for (const scale of [1.3, 1.5, 2]) {
  test(`Android ${scale}x text grows the map's bottom card with its text, and the controls above it follow`, async ({ page }) => {
    await page.setViewportSize({ width: 412, height: 840 });
    await installNativeShell(page, "android");
    const applyScale = (fontScale: number) => {
      const root = document.documentElement;
      root.setAttribute("data-text-scale", "large");
      root.style.fontSize = `${fontScale * 100}%`;
    };
    await page.addInitScript(applyScale, scale);
    await page.goto("/map");
    const card = page.locator(".mapPeek");
    await expect(card).toBeVisible({ timeout: 60_000 });
    await page.evaluate(applyScale, scale);
    await page.evaluate(() => document.fonts.ready);
    // The tallest answer the card holds: a lens label wrapped under
    // "Cheapest in this view", over the figure line with a walk.
    const geometry = await card.evaluate(async (element) => {
      const answer = element.querySelector<HTMLElement>(".mapPeekAnswer")!;
      answer.innerHTML =
        '<span class="mapPeekEyebrow"><span>Cheapest in this view</span><span class="mapPeekLabel">· Alcohol-free</span></span>' +
        '<span class="mapPeekLine"><span class="mapPeekPrice">£12.00</span>' +
        '<span class="mapPeekName">The Marquis of Granby</span><span class="mapPeekWalk">12 min walk</span></span>';
      await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      const rect = (selector: string) => {
        const found = document.querySelector<HTMLElement>(selector);
        if (!found || getComputedStyle(found).visibility === "hidden") return null;
        const box = found.getBoundingClientRect();
        return box.width > 0 && box.height > 0
          ? { top: box.top, bottom: box.bottom, left: box.left, right: box.right, height: box.height }
          : null;
      };
      const textBox = (found: HTMLElement) => {
        const range = document.createRange();
        range.selectNodeContents(found);
        const box = range.getBoundingClientRect();
        return { top: box.top, bottom: box.bottom };
      };
      // A text range ends at the font's whole descent below the baseline,
      // which a 1rem line box never holds; what paints is the glyphs' own ink.
      const context = document.createElement("canvas").getContext("2d")!;
      const inkBottom = (found: HTMLElement) => {
        const style = getComputedStyle(found);
        context.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
        const metrics = context.measureText(found.textContent ?? "");
        return textBox(found).bottom - metrics.fontBoundingBoxDescent + metrics.actualBoundingBoxDescent;
      };
      const eyebrow = answer.querySelector<HTMLElement>(".mapPeekEyebrow")!;
      const line = answer.querySelector<HTMLElement>(".mapPeekLine")!;
      const price = answer.querySelector<HTMLElement>(".mapPeekPrice")!;
      return {
        root: parseFloat(getComputedStyle(document.documentElement).fontSize),
        figureFont: parseFloat(getComputedStyle(price).fontSize),
        card: rect(".mapPeek")!,
        answer: rect(".mapPeekAnswer")!,
        door: rect(".mapPeek .mobilePlanActivation"),
        contentTop: eyebrow.getBoundingClientRect().top,
        contentBottom: line.getBoundingClientRect().bottom,
        eyebrowLines: Math.round(
          eyebrow.getBoundingClientRect().height / parseFloat(getComputedStyle(eyebrow).lineHeight),
        ),
        labelText: textBox(answer.querySelector<HTMLElement>(".mapPeekLabel")!),
        figureInk: Math.max(
          ...[price, ...answer.querySelectorAll<HTMLElement>(".mapPeekName, .mapPeekWalk")].map(inkBottom),
        ),
        lineTop: line.getBoundingClientRect().top,
        nearMe: rect(".mobileMapLocateFab"),
        palDoor: rect(".mobileMapPalDoor"),
        pal: rect(".palSummon") ?? rect(".palVoiceBar"),
        list: rect(".mapPeekList")!,
      };
    });
    expect(geometry.root, "the root grows with the text").toBeCloseTo(16 * scale);
    expect(geometry.figureFont, "the figure's text is enlarged").toBeCloseTo(16 * scale);
    expect(geometry.card.top, "the enlarged card stays within the phone").toBeGreaterThanOrEqual(0);
    expect(geometry.card.bottom, "the card stays above the dock").toBeLessThanOrEqual(840);
    expect(geometry.eyebrowLines, "the eyebrow is at most two lines").toBeLessThanOrEqual(2);
    expect(geometry.labelText.bottom, "the label's text never runs into the figure line").toBeLessThanOrEqual(geometry.lineTop + 1);
    expect(geometry.contentTop, "the eyebrow stays inside the answer row").toBeGreaterThanOrEqual(geometry.answer.top - 1);
    expect(geometry.contentBottom, "the figure line stays inside the answer row").toBeLessThanOrEqual(geometry.answer.bottom + 1);
    expect(geometry.door, "the plan door rides in the card").not.toBeNull();
    expect(geometry.answer.bottom, "the answer never runs under the door").toBeLessThanOrEqual(geometry.door!.top + 0.5);
    expect(geometry.list.top, "List follows the enlarged answer").toBeGreaterThanOrEqual(geometry.answer.bottom);
    expect(geometry.list.bottom, "List never runs under the plan door").toBeLessThanOrEqual(geometry.door!.top);
    expect(geometry.list.height, "List keeps a touch target").toBeGreaterThanOrEqual(44);
    expect(geometry.figureInk, "the figure line's text never runs under the door").toBeLessThanOrEqual(geometry.door!.top + 0.5);
    expect(geometry.nearMe, "Near me is painted").not.toBeNull();
    const pal = geometry.pal ?? geometry.palDoor;
    expect(pal, "a Pal control is painted").not.toBeNull();
    for (const [name, other] of [["Near me", geometry.nearMe!], ["the Pal control", pal!]] as const) {
      const overlap =
        geometry.card.left < other.right &&
        other.left < geometry.card.right &&
        geometry.card.top < other.bottom &&
        other.top < geometry.card.bottom;
      expect(overlap, `the grown card clears ${name}: ${JSON.stringify([geometry.card, other])}`).toBe(false);
    }
  });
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
  await expect(controls).toHaveCount(8);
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
    await expect(page.getByRole("checkbox", { name: /^I confirm I'm 18 or over/ })).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 20_000 });
  const adult = page.locator(".palToggleRow").filter({ hasText: "I confirm" });
  const adultBox = await adult.boundingBox();
  expect(adultBox!.width).toBeGreaterThanOrEqual(48);
  expect(adultBox!.height).toBeGreaterThanOrEqual(48);
  await adult.click();
  await expect(adult.locator("input")).toBeChecked();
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
