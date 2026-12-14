import { expect, test, type Locator } from "@playwright/test";
import { installAuthDoubles, seedSignedIn } from "./helpers/authDoubles";

// WebKit service workers bypass the controlled chat-response fixture.
test.use({ serviceWorkers: "block" });

// Pal needs an account, and the e2e Supabase is fake.
test.beforeEach(async ({ page }) => {
  await installAuthDoubles(page);
  await seedSignedIn(page, "A");
});

async function pinPositions(canvas: Locator) {
  return canvas.evaluate((element) => {
    const frame = element.getBoundingClientRect();
    return Array.from(element.querySelectorAll(".palChatMapAnchor"), (anchor) => {
      const pin = anchor.getBoundingClientRect();
      return { x: Math.round((pin.x - frame.x - frame.width / 2) * 10) / 10, y: Math.round((pin.y - frame.y - frame.height / 2) * 10) / 10 };
    });
  });
}

async function settledPinPositions(canvas: Locator) {
  let previous = "";
  let stable = 0;
  await expect.poll(async () => {
    const current = JSON.stringify(await pinPositions(canvas));
    stable = current === previous ? stable + 1 : 0;
    previous = current;
    return stable;
  }, { intervals: [100] }).toBeGreaterThanOrEqual(3);
  return pinPositions(canvas);
}

for (const viewport of [{ width: 390, height: 844 }, { width: 1440, height: 1000 }]) {
  test(`an empty replacement search keeps plain-map navigation at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto("/pal/chat");
    const field = page.getByRole("textbox", { name: "Where, how many, what budget", exact: true });
    await field.fill("Find four pubs in Soho");
    await page.getByRole("button", { name: "Ask", exact: true }).click();
    const map = page.getByRole("region", { name: "4 pubs on the map", exact: true });
    await expect(map.locator('[data-map-ready="true"]')).toBeVisible({ timeout: 20_000 });
    await map.scrollIntoViewIfNeeded();
    for (const pin of await map.locator(".palChatMapPin").all()) await pin.click({ trial: true });
    await page.route("**/api/pub-pal/chat", route => route.fulfill({ json: {
      answer: "No matching listed pubs for the replacement search.", cards: [], proposals: [], sources: [], status: "ready", toolsUsed: ["search_venues"],
    } }));
    await field.fill("Find four pubs in a different area");
    await page.getByRole("button", { name: "Ask", exact: true }).click();
    await expect(page.getByText("No matching listed pubs for the replacement search.", { exact: true })).toBeVisible();
    await field.fill("Show me the map");
    await page.getByRole("button", { name: "Ask", exact: true }).click();
    await expect(page).toHaveURL(/\/map$/);
  });

  for (const acknowledge of [false, true]) {
  test(`a typed map follow-up${acknowledge ? " after an acknowledgement" : ""} retains the four choices and the reader's camera at ${viewport.width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize(viewport);
    await page.goto("/pal/chat");
    const field = page.getByRole("textbox", { name: "Where, how many, what budget", exact: true });
    await field.fill("Find me four pubs in Soho and show them on the map.");
    await page.getByRole("button", { name: "Ask", exact: true }).click();
    const map = page.getByRole("region", { name: "4 pubs on the map", exact: true });
    const canvas = map.locator('.palChatMapCanvas[data-map-ready="true"]');
    await expect(canvas).toBeVisible({ timeout: 20_000 });
    const pins = map.locator(".palChatMapPin");
    const ids = await pins.evaluateAll(nodes => nodes.map(node => node.getAttribute("data-venue-id")));
    expect(ids).toHaveLength(4);
    await canvas.scrollIntoViewIfNeeded();
    for (const pin of await pins.all()) await pin.click({ trial: true });
    const identity = await map.locator("canvas").elementHandle();
    const box = await canvas.boundingBox();
    await page.mouse.move(box!.x + box!.width / 2, box!.y + 30);
    await page.mouse.down();
    await page.mouse.move(box!.x + box!.width / 2 + 25, box!.y + 40, { steps: 10 });
    await page.mouse.up();
    const moved = await settledPinPositions(canvas);
    await map.screenshot({ path: testInfo.outputPath("choices-before-map-followup.png") });
    if (acknowledge) {
      await field.fill("Thanks");
      await page.getByRole("button", { name: "Ask", exact: true }).click();
      await expect(page.locator(".palChatRow--pal").last()).toContainText("welcome");
    }
    const followup = acknowledge ? "Show me the map" : "Show those pubs on the map";
    await field.fill(followup);
    await page.getByRole("button", { name: "Ask", exact: true }).click();
    await expect(map).toBeFocused();
    await expect(page.locator(".palChatRow--user").filter({ hasText: followup })).toHaveCount(1);
    await expect(page).toHaveURL(/\/pal\/chat$/);
    expect(await map.locator("canvas").evaluate((node, old) => node === old, identity)).toBe(true);
    expect(await settledPinPositions(canvas)).toEqual(moved);
    expect(await pins.evaluateAll(nodes => nodes.map(node => node.getAttribute("data-venue-id")))).toEqual(ids);
    for (const pin of await pins.all()) await pin.click({ trial: true });
    await map.screenshot({ path: testInfo.outputPath("choices-after-map-followup.png") });
  });

  }

  test(`repeated budget follow-ups retain Soho through reload at ${viewport.width}px`, async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize(viewport);
    await page.goto("/pal/chat");
    const composer = page.getByRole("textbox", { name: "Where, how many, what budget", exact: true });
    await composer.fill("Find me four pubs in Soho and show them on the map.");
    await page.getByRole("button", { name: "Ask", exact: true }).click();
    await expect(page.locator(".palChatCards .palChatCard")).toHaveCount(4);
    for (const [index, budget] of [6.80, 6.70, 6.60, 6.50].entries()) {
      if (index === 3) await page.reload();
      await composer.fill(`Same area, under £${budget.toFixed(2)} a pint`);
      const responsePromise = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/pub-pal/chat" && response.request().method() === "POST");
      await page.getByRole("button", { name: "Ask", exact: true }).click();
      expect((await responsePromise).ok()).toBe(true);
      await expect(page.locator(".palChatCards")).toHaveCount(index + 2);
      const reply = page.locator(".palChatRow--pal").last();
      await expect(reply.locator(".palChatLocality")).toHaveText("In Soho, the area you named.");
      await expect(reply.locator(".palChatRecall")).toHaveCount(0);
      await expect(reply).toContainText("Shakespeares Head");
      await expect(reply).not.toContainText("Name a listed pub to check a price");
      const prices = await reply.locator(".palChatCardPrice").allTextContents();
      expect(prices.length).toBeGreaterThan(0);
      for (const price of prices) expect(Number(price.replace(/[^0-9.]/g, ""))).toBeLessThanOrEqual(budget);
    }
  });

  test(`four Soho recommendations stay with their map at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto("/pal/chat");
    await page.getByRole("textbox", { name: "Where, how many, what budget" }).fill(
      "Find me four pubs in Soho and show them on the map.",
    );
    await page.getByRole("button", { name: "Ask", exact: true }).click();
    await expect(page.locator(".palChatCards .palChatCard")).toHaveCount(4);
    await expect(page).toHaveURL(/\/pal\/chat$/);
    const map = page.getByRole("region", { name: "4 pubs on the map" });
    await expect(map).toBeVisible();
    await expect(map.locator('.palChatMapCanvas[data-map-ready="true"]')).toBeVisible({ timeout: 20_000 });
    await expect(map.locator(".palChatMapPin")).toHaveCount(4);
    for (const name of await page.locator(".palChatCardTitle").allTextContents()) {
      await expect(map).toContainText(name);
    }
    const pin = map.locator(".palChatMapPin").first();
    const selectedId = await pin.getAttribute("data-venue-id");
    await pin.click();
    await expect(page).toHaveURL(new RegExp(`/map\\?sel=${selectedId}`));
    await expect(page.locator(".venueInspector")).toBeAttached({ timeout: 30_000 });
    await expect(page.locator(".venueInspector")).toContainText("Shakespeares Head");
    await page.goBack();
    if (new URL(page.url()).pathname === "/map") await page.goBack();
    await expect(page).toHaveURL(/\/pal\/chat$/);
    await expect(page.locator(".palChatCards .palChatCard")).toHaveCount(4);
    await expect(page.getByRole("region", { name: "4 pubs on the map" })).toBeVisible();
    await page.getByRole("textbox", { name: "Where, how many, what budget" }).fill("Same area, but under £6.50 a pint.");
    await page.getByRole("button", { name: "Ask", exact: true }).click();
    const refined = page.locator(".palChatCards").last();
    await expect(page.locator(".palChatCards")).toHaveCount(2);
    await expect(refined).toContainText("Shakespeares Head");
    await expect(refined).not.toContainText("Comptons of Soho");
    const prices = await refined.locator(".palChatCardPrice").allTextContents();
    expect(prices.length).toBeGreaterThan(0);
    for (const price of prices) expect(Number(price.replace(/[^0-9.]/g, ""))).toBeLessThanOrEqual(6.5);
    await page.getByRole("textbox", { name: "Where, how many, what budget" }).fill("Same area, but under £6.30 a pint.");
    await page.getByRole("button", { name: "Ask", exact: true }).click();
    await expect(page.locator(".palChatCards")).toHaveCount(3);
    await expect(refined).toContainText("Shakespeares Head");
    await expect(refined).not.toContainText("Golden Lion");
    await page.getByRole("button", { name: "New conversation", exact: true }).click();
    await expect(page.locator(".palChatCards .palChatCard")).toHaveCount(0);
    await expect(page.getByRole("textbox", { name: "Where, how many, what budget" })).toBeFocused();
    await page.reload();
    await expect(page.locator(".palChatCards .palChatCard")).toHaveCount(0);
  });
}
