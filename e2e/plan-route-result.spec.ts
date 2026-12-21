import { type Page } from "@playwright/test";
import { expect, test } from "./helpers/realPlanHost";
import { storeThemeChoice } from "./helpers/themeClock";

import { openPlanSuggestions } from "./helpers/planDescribeFirst";
import { signInForPlanner } from "./helpers/authDoubles";
// The Plan result reads as a route. After "Plan it" the first thing on the page
// is a heading, ONE summary line, the stops as cards with the walk between
// them, and the settings behind "Tune details". There is no field to type a
// venue name into: a stop is a venue record, not a string.
//
// The generator is stubbed so the figures are known: three listed pubs, with
// their routed walking minutes and pint prices, exactly as /api/plans/generate
// sends them. Prices 5.60 + 5.20 + 6.60 = 17.40, walks 4 + 5 = 9.

const STOPS = [
  { venueId: "venue-xjf3n0", venueName: "Arnos Arms", walkingMinutesFromPrevious: null, estimatedPintPricePence: 560 },
  { venueId: "venue-1f5ygjb", venueName: "The Bohemia", walkingMinutesFromPrevious: 4, estimatedPintPricePence: 520 },
  { venueId: "venue-3h52h", venueName: "The Elephant Inn", walkingMinutesFromPrevious: 5, estimatedPintPricePence: 660 },
].map((stop, position) => ({
  ...stop,
  position,
  priceEvidence: { pence: stop.estimatedPintPricePence, source: { label: "Pub list", url: "https://example.com", observedAt: "2026-10-02" }, confidenceState: "fresh" },
  reason: "Close to the heart of the area.",
  operationalEvidence: { transportBasis: "openrouteservice foot-walking route duration" },
  alternatives: [],
}));

const GENERATED = {
  grounded: true,
  groundingProof: "stub-proof",
  operationKey: "stub-operation",
  inferredContext: {
    nightArea: "clapham", daypart: "evening", partyType: "friends", groupSize: 4, budget: "value",
    stopCount: 3, atmosphere: [], foodNeeds: [], accessibilityNeeds: [], zeroProof: false,
    drinkCategory: null, budgetLimitPence: null, transportConstraints: [], wetherspoonsPreferred: false,
  },
  stops: STOPS,
  alternatives: [],
};

test.beforeEach(async ({ page }, testInfo) => {
  if (!testInfo.tags.includes("@disposable-plan-auth")) await signInForPlanner(page);
});

async function sortARoute(page: Page): Promise<void> {
  await page.route("**/api/plans/generate", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(GENERATED) }),
  );
  await page.addInitScript(() => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
  });
  await page.goto("/plan");
  await openPlanSuggestions(page);
  await page.waitForLoadState("networkidle");
  // A server-painted Plan it is tappable before React attaches, and that tap
  // is dropped with nothing on screen to say so (e2e/AGENTS.md, "A LONE CLICK
  // IS NOT A WAIT FOR HYDRATION"). Retry the fill and the tap, not the wait.
  const description = page.getByRole("textbox", { name: "Where, how many, what budget" });
  const planIt = page.getByRole("button", { name: "Plan it", exact: true });
  const summary = page.getByTestId("plan-route-summary");
  await expect(async () => {
    await description.fill("Quiet in Clapham for 4");
    await planIt.click();
    await expect(summary).toBeVisible({ timeout: 5_000 });
  }).toPass({ timeout: 45_000 });
  // The summary can paint before the stop-list chunk arrives.
  await expect(page.locator(".planStop__name")).toHaveText(STOPS.map((stop) => stop.venueName));
}

test.describe("the Plan result is a route", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("heading, one summary line, three cards, two walks, and no venue-name field", async ({ page }) => {
    await sortARoute(page);

    await expect(page.getByRole("heading", { level: 1, name: /^(Tonight|Today|Tomorrow night) in Clapham$/ })).toBeVisible();
    // The summary leads with the night's own date and time, because the
    // composer's default steps over tonight late in the evening.
    await expect(page.getByTestId("plan-route-summary")).toHaveText(
      /^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d{1,2} [A-Z][a-z]{2}, \d{2}:\d{2} · 3 stops · £17\.40 a head · 9 min walk$/,
    );
    await expect(page.getByText("One pint per person at each stop.", { exact: true })).toBeVisible();
    await expect(page.locator(".planStops input")).toHaveCount(0);

    const cards = page.locator(".planComposer__stop");
    await expect(cards).toHaveCount(3);
    await expect(cards.locator(".planStop__name")).toHaveText(["Arnos Arms", "The Bohemia", "The Elephant Inn"]);
    await expect(cards.locator(".planStop__price")).toHaveText(["£5.60", "£5.20", "£6.60"]);
    const walks = page.locator(".planStop__walkLabel");
    await expect(walks).toHaveText(["4 min walk", "5 min walk"]);

    await expect(cards.locator("time")).toHaveCount(0);
    // The settings are not in front of the answer.
    await expect(page.locator(".planComposer__context")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Plan it again" })).toHaveCount(0);
  });

  test("Tune details holds the settings, and closes on Escape", async ({ page }) => {
    await sortARoute(page);
    await page.getByRole("button", { name: "Tune details" }).click();
    const sheet = page.getByRole("dialog", { name: "Tune details" });
    await expect(sheet).toBeVisible();
    await expect(sheet.getByRole("combobox", { name: "Area" })).toHaveValue("clapham");
    await expect(sheet.getByRole("button", { name: "Plan it again" })).toBeVisible();
    // 16px inputs: iOS zooms the page into anything smaller.
    const size = await sheet.getByRole("textbox", { name: "Where, how many, what budget" }).evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    expect(size).toBeGreaterThanOrEqual(16);
    await page.keyboard.press("Escape");
    await expect(sheet).toHaveCount(0);
  });

  test("Alt and the arrow keys move a stop, and a pure reorder never asks for a refresh", async ({ page }) => {
    await sortARoute(page);
    await page.locator(".planStop__open").nth(1).focus();
    await page.keyboard.press("Alt+ArrowUp");
    await expect(page.locator(".planStop__name")).toHaveText(["The Bohemia", "Arnos Arms", "The Elephant Inn"]);
    // Same venues, same proof: the route is still lockable.
    await expect(page.locator(".planComposer__routeStale")).toHaveCount(0);
    await expect(page.locator("#plan-route-status")).toContainText("moved to place 1");
  });

  test("removing a stop asks for a refresh and keeps the other cards", async ({ page }) => {
    await sortARoute(page);
    await page.locator(".planStop__open").nth(2).focus();
    await page.keyboard.press("Delete");
    await expect(page.locator(".planComposer__stop")).toHaveCount(2);
    await expect(page.locator(".planComposer__routeStale")).toBeVisible();
  });

  test("a mouse in a narrow list finds Remove behind More, never stacked under the card", async ({ page }) => {
    await sortARoute(page);
    const card = page.locator(".planComposer__stop").nth(1);
    const remove = page.getByRole("button", { name: "Remove stop 2" });
    await expect(remove).toHaveCSS("opacity", "0");
    const cardBox = (await card.locator(".planStop__surface").boundingBox())!;
    const removeBox = (await remove.boundingBox())!;
    expect(removeBox.y).toBeLessThan(cardBox.y + cardBox.height);
    await page.getByRole("button", { name: "Show Remove for stop 2" }).click();
    await expect(card).toHaveAttribute("data-revealed", "true");
    await expect(remove).toHaveCSS("opacity", "1");
    await remove.click();
    await expect(page.locator(".planComposer__stop")).toHaveCount(2);
  });

  test("a stop added by hand is a pub finder until a pub is chosen", async ({ page }) => {
    await sortARoute(page);
    await page.getByRole("button", { name: "Add more pubs" }).click();
    await page.getByRole("button", { name: "Add another stop" }).click();
    const finder = page.getByLabel("Find a pub for stop 4");
    await expect(finder).toBeVisible();
    // The open Add more pubs panel keeps its own search below the stops.
    await expect(page.locator(".planStops__list input")).toHaveCount(1);
  });
});

for (const viewport of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
  test.describe(`the Tune details scrim at ${viewport.width}px`, () => {
    test.use({ viewport });

    test("a tap on the dimmed page closes the sheet while its trap holds the page inert", async ({ page }) => {
      await sortARoute(page);
      await page.getByRole("button", { name: "Tune details" }).click();
      const sheet = page.getByRole("dialog", { name: "Tune details" });
      await expect(sheet).toBeVisible();
      await expect.poll(() => page.locator(".planTune__scrim").evaluate((node) => (node as HTMLElement).inert)).toBe(true);
      // The real hit test: the point is over the scrim, which is inert, so the
      // press lands on the sheet's wrapper beneath it.
      expect(await page.evaluate(() => document.elementFromPoint(8, 8)?.className)).toBe("planTune");
      await page.mouse.click(8, 8);
      await expect(sheet).toBeHidden();
    });

    test("Plan it again closes the sheet and leaves focus on the new route's status", async ({ page }) => {
      await sortARoute(page);
      await page.getByRole("button", { name: "Tune details" }).click();
      const sheet = page.getByRole("dialog", { name: "Tune details" });
      await sheet.getByRole("button", { name: "Plan it again" }).click();
      await expect(sheet).toBeHidden();
      await expect(page.locator("#plan-route-status")).toBeFocused();
    });

    test("while Plan it again is in flight, focus stays on the busy button inside the sheet", async ({ page }) => {
      await sortARoute(page);
      let answer: () => void = () => undefined;
      const answered = new Promise<void>((resolve) => { answer = resolve; });
      await page.route("**/api/plans/generate", async (route) => {
        await answered;
        await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(GENERATED) });
      });
      await page.getByRole("button", { name: "Tune details" }).click();
      const sheet = page.getByRole("dialog", { name: "Tune details" });
      await sheet.getByRole("button", { name: "Plan it again" }).click();
      // The browser drops focus from a disabled control at its next rendering
      // update, so the check waits two frames for that to have happened.
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      await expect(sheet.getByRole("button", { name: "Planning…" })).toBeFocused();
      answer();
      await expect(sheet).toBeHidden();
      await expect(page.locator("#plan-route-status")).toBeFocused();
    });
  });
}

// Real touch input over CDP (Playwright has no swipe): a pointer that reports
// itself as touch, so the card's own long-press lift and swipe-to-remove run
// exactly as they do on a phone. The pointer media are forced coarse because
// emulated touch alone leaves the page reading (hover: hover).
test.describe("the stop cards under a thumb", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("the generated crawl keeps hand-picked stops through a reload", { tag: "@disposable-plan-auth" }, async ({ page }, testInfo) => {
    await storeThemeChoice(page, "light");
    await sortARoute(page);
    await page.getByRole("button", { name: "Edit stops", exact: true }).tap();
    await page.getByRole("button", { name: "Remove The Bohemia", exact: true }).tap();
    await expect(page.locator(".planOwnCrawl__summary")).toContainText("£12.20");

    await page.getByRole("button", { name: "Swap The Elephant Inn", exact: true }).tap();
    await page.getByRole("searchbox", { name: "Find a replacement pub" }).fill("The Oxford Arms");
    await page.getByRole("button", { name: "Swap to The Oxford Arms", exact: true }).tap();
    await page.getByRole("searchbox", { name: "Find a pub" }).fill("The Black Heart");
    await page.getByRole("button", { name: "Add The Black Heart", exact: true }).tap();
    await page.getByRole("link", { name: "The Black Heart", exact: true }).press("Alt+ArrowUp");

    const order = ["Arnos Arms", "The Black Heart", "The Oxford Arms"];
    await expect(page.locator(".planStop__name")).toHaveText(order);
    await page.reload();

    await expect(page.locator(".planStop__name")).toHaveText(order);
    await expect(page.getByRole("button", { name: "Create & get invite link", exact: true })).toBeEnabled();
    await expect(page.locator(".planComposer__routeStale")).toHaveCount(0);
    await expect(page.getByText("Recovered a route that needs refreshing before it can be locked.")).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath("after-generated-crawl.png"), fullPage: true });
    await expect(page.getByRole("link", { name: "You", exact: true }).first()).toBeVisible();
    const created = page.waitForResponse((response) =>
      new URL(response.url()).pathname === "/api/plans" && response.request().method() === "POST");
    await page.getByRole("button", { name: "Create & get invite link", exact: true }).tap();
    const response = await created;
    expect(response.status()).toBe(201);
    expect(response.request().postDataJSON().context).toMatchObject({
      nightArea: "clapham", groupSize: 4, budget: "value", stopCount: order.length,
    });
    const { plan } = await response.json() as { plan: { stops: Array<{ venueName: string }> } };
    expect(plan.stops.map(({ venueName }) => venueName)).toEqual(order);
  });

  async function touchPage(page: Page, prepare = sortARoute) {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setEmulatedMedia", {
      features: [{ name: "pointer", value: "coarse" }, { name: "hover", value: "none" }],
    });
    await prepare(page);
    const stops = page.locator(".planStops");
    await expect(stops).toBeVisible();
    await stops.evaluate((node) => {
      let scroller = node.parentElement;
      while (scroller && !(scroller.scrollHeight > scroller.clientHeight && /auto|scroll/.test(getComputedStyle(scroller).overflowY))) {
        scroller = scroller.parentElement;
      }
      (scroller ?? document.scrollingElement!).scrollBy({ top: node.getBoundingClientRect().top - 150, behavior: "instant" });
    });
    await expect(stops).toBeInViewport();
    const touch = (type: string, x: number, y: number) =>
      cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y, id: 1 }] } as never);
    const surface = async (index: number) => {
      const card = page.locator(".planStop__surface").nth(index);
      await expect(card).toBeVisible();
      const box = await card.boundingBox();
      if (!box) throw new Error(`no card ${index}`);
      return box;
    };
    return { touch, surface };
  }

  test("a swipe left shows Remove, and Remove drops the stop", async ({ page }) => {
    const { touch, surface } = await touchPage(page);
    const card = await surface(1);
    const y = card.y + card.height / 2;
    await touch("touchStart", card.x + 160, y);
    for (let step = 1; step <= 8; step += 1) await touch("touchMove", card.x + 160 - step * 14, y);
    await touch("touchEnd", 0, 0);
    await expect(page.locator(".planStop[data-revealed='true']")).toHaveCount(1);
    await page.getByRole("button", { name: "Remove stop 2" }).click();
    await expect(page.locator(".planComposer__stop")).toHaveCount(2);
    await expect(page.locator(".planComposer__routeStale")).toBeVisible();
  });

  test("a still hold lifts a card, and dropping it above another reorders the route", async ({ page }) => {
    const { touch, surface } = await touchPage(page);
    const last = await surface(2);
    const first = await surface(0);
    const x = last.x + 120;
    const y = last.y + last.height / 2;
    await touch("touchStart", x, y);
    await expect(page.locator(".planStop[data-lifted='true']")).toHaveCount(1);
    const target = first.y + 10;
    for (let step = 1; step <= 14; step += 1) await touch("touchMove", x, y + ((target - y) * step) / 14);
    await touch("touchEnd", 0, 0);
    await expect(page.locator(".planStop__name")).toHaveText(["The Elephant Inn", "Arnos Arms", "The Bohemia"]);
    // A pure reorder keeps the proof the generator minted, so it still locks.
    await expect(page.locator(".planComposer__routeStale")).toHaveCount(0);
  });

  test("a chosen crawl keeps its pubs, order and details without generating a route", async ({ page }) => {
    let generations = 0;
    page.on("request", (request) => {
      if (new URL(request.url()).pathname === "/api/plans/generate") generations++;
    });
    const { touch, surface } = await touchPage(page, async () => {
      await page.goto("/plan");
      const search = page.getByRole("searchbox", { name: "Find a pub" });
      await expect(page.getByRole("list", { name: "Stops, in walking order" })).toHaveCount(0);
      for (const name of ["The Elephants Head", "The Oxford Arms", "The Black Heart"]) {
        await search.fill(name);
        await page.getByRole("button", { name: `Add ${name}`, exact: true }).tap();
      }
      await search.fill("Cross Keys");
      const matches = page.getByRole("list", { name: "Pub search results" });
      await expect(matches.getByRole("button", { name: "Add Cross Keys", exact: true })).toBeVisible();
      await expect(matches.getByRole("button").first()).not.toContainText("Barking and Dagenham");
      await search.clear();
    });

    const first = await surface(0);
    const second = await surface(1);
    const x = second.x + 100;
    const y = second.y + second.height / 2;
    await touch("touchStart", x, y);
    await expect(page.locator(".planStop[data-lifted='true']")).toHaveCount(1);
    for (let step = 1; step <= 14; step++) {
      await touch("touchMove", x, y + ((first.y + 10 - y) * step) / 14);
    }
    await touch("touchEnd", 0, 0);
    await page.getByRole("button", { name: "Remove The Black Heart", exact: true }).tap();
    await expect(page.locator(".planStop__name")).toHaveText(["The Oxford Arms", "The Elephants Head"]);
    await expect(page.locator(".planStop__walkLabel")).toContainText(/\d+ min walk/);
    await page.getByLabel("Name the crawl").fill("Camden with mates");
    await page.reload();

    await expect(page.locator(".planStop__name")).toHaveText(["The Oxford Arms", "The Elephants Head"]);
    await expect(page.getByLabel("Name the crawl")).toHaveValue("Camden with mates");
    expect(generations).toBe(0);
  });

  test("a scroll that starts on a card is still a scroll", async ({ page }) => {
    const { touch, surface } = await touchPage(page);
    const card = await surface(1);
    const before = await page.evaluate(() => window.scrollY);
    const x = card.x + 160;
    const y = card.y + card.height / 2;
    await touch("touchStart", x, y);
    for (let step = 1; step <= 10; step += 1) await touch("touchMove", x, y - step * 12);
    await touch("touchEnd", 0, 0);
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(before);
    await expect(page.locator(".planStop__name")).toHaveText(["Arnos Arms", "The Bohemia", "The Elephant Inn"]);
  });
});
