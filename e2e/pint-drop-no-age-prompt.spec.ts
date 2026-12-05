import { expect, test, type Page } from "@playwright/test";

import { ACCOUNTS, installAuthDoubles } from "./helpers/authDoubles";
import { COMMUNITY_SHEET_FIXTURE_VENUE_ID } from "./helpers/communitySheetFixture";
import { installDeterministicMapBasemap } from "./helpers/mapNetworkFixtures";
import { attachSpillBill } from "./helpers/priceBill";

// Browser UI coverage only. Provider authentication and the write are
// explicit doubles. Server policy belongs to route tests. A signed-in account
// with a handle and no age answer logs a priced Pint Drop, and the composer
// asks no age question on the way. All priced requests here must use the real
// Pint Drop composer and endpoint.
test.use({ launchOptions: { args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] } });

const VENUE_ID = COMMUNITY_SHEET_FIXTURE_VENUE_ID;
const PRICE = "5.50";
const DRINK = "Fixture pale ale";
async function installLane(page: Page) {
  const posts: { price: string; drink: string; receiptName: string }[] = [];
  let successes = 0;
  let assertions = 0;
  let priceSubmitPosts = 0;
  let socialAccessReads = 0;
  const drops: Record<string, unknown>[] = [];

  await page.route("**/api/price-submit**", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    priceSubmitPosts += 1;
    await route.fulfill({ status: 500, json: { error: "Wrong price endpoint for this probe." } });
  });
  await page.route("**/api/pint-drops**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname !== "/api/pint-drops") return route.fallback();
    if (request.method() === "GET") {
      await route.fulfill({ json: { drops: url.searchParams.has("venueId") && url.searchParams.get("venueId") !== VENUE_ID ? [] : drops } });
      return;
    }
    expect(request.method()).toBe("POST");
    expect(request.headers()["content-type"]).toContain("multipart/form-data;");
    const body = request.postDataBuffer();
    expect(body).not.toBeNull();
    const form = await new Response(new Uint8Array(body!), {
      headers: { "Content-Type": request.headers()["content-type"]! },
    }).formData();
    expect(form.get("venueId")).toBe(VENUE_ID);
    expect(form.get("handle")).toBe(ACCOUNTS.A.handle);
    expect(form.get("priceGbp")).toBe(PRICE);
    expect(form.get("drink")).toBe(DRINK);
    const receipt = form.get("receipt_photo");
    expect(receipt).not.toBeNull();
    expect(typeof receipt).not.toBe("string");
    // Chromium omits file bytes from intercepted multipart request bodies.
    // Check the rendered bill preview before submission and its name here.
    const receiptName = receipt && typeof receipt !== "string" ? receipt.name : "";
    expect(receiptName).toBe("bill.jpg");
    posts.push({ price: String(form.get("priceGbp")), drink: String(form.get("drink")), receiptName });
    successes += 1;
    const drop = {
      id: "f924cf8c-bc2c-4c7d-9b30-4b12fa80f87e", venueId: VENUE_ID,
      handle: ACCOUNTS.A.handle, drink: DRINK, priceGbp: 5.5,
      passedDownNote: "", era: "", vibeTags: [], visibility: "public",
      provenance: "contributor", status: "visible", createdAt: new Date().toISOString(),
      pintPhotoUrl: null, venuePhotoUrl: null,
    };
    drops.splice(0, drops.length, drop);
    await route.fulfill({ status: 201, json: { drop } });
  });
  await page.route("**/api/social/access", async (route) => {
    socialAccessReads += 1;
    await route.fulfill({ status: 503, json: {
      state: "unavailable",
    } });
  });
  await page.route("**/api/identity/adult-assertion", async (route) => {
    assertions += 1;
    await route.fulfill({ status: 500, json: { error: "No price asks an age question." } });
  });
  return { posts, state: () => ({ successes, assertions, priceSubmitPosts, socialAccessReads }) };
}

async function openComposer(page: Page) {
  const expand = page.getByRole("button", { name: "Expand sheet", exact: true });
  await expect.poll(async () => (await page.locator(".venueInspector:visible").count()) > 0 || await expand.isVisible()).toBe(true);
  if (!(await page.locator(".venueInspector:visible").count()) && await expand.isVisible()) await expand.click();
  const inspector = page.locator(".venueInspector:visible").first();
  const pints = inspector.locator("#venuePanel-pints");
  await expect(async () => {
    await inspector.getByRole("tab", { name: "Prices", exact: true }).click();
    await expect(pints).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 20_000 });
  const form = pints.getByRole("form", { name: "Pint Drop composer", exact: true });
  if (!(await form.isVisible())) {
    await expect(async () => {
      await pints.getByRole("button", { name: /^Log what you paid at / }).click();
      await expect(form).toBeVisible({ timeout: 1_000 });
    }).toPass({ timeout: 20_000 });
  }
  await expect(form).not.toHaveAttribute("aria-busy", "true");
  return { pints, form };
}

async function submitPrice(page: Page) {
  const { pints, form } = await openComposer(page);
  await form.getByTestId("spill-price-step").locator("input").first().fill(PRICE);
  await form.getByLabel("Drink", { exact: true }).fill(DRINK);
  await attachSpillBill(form);
  await expect.poll(() => form.getByRole("img", { name: "Preview of the bill behind your price", exact: true })
    .evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
  const button = form.getByRole("button", { name: "Log it", exact: true });
  await expect(button).toBeEnabled();
  // A write is clicked once. Only non-writing hydration taps above may retry.
  await button.click();
  await expect(form).toBeHidden();
  return pints;
}

for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 800 }]) {
  test.describe(`Pint Drop with no age answer at ${viewport.width}`, () => {
    test.use({ viewport, storageState: { cookies: [], origins: [] }, serviceWorkers: "block" });
    test.setTimeout(120_000);
    test.beforeEach(async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.addInitScript(() => {
        localStorage.setItem("pubmax-tour-v1-done", "1");
        localStorage.setItem("pubmax_onboarding_dismissed", "1");
        sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
        localStorage.setItem("pubmax:map-first-visit-arrival:v1", "dismissed");
        sessionStorage.setItem("pubmax:citySuggestDismiss:v1", "1");
      });
      await installDeterministicMapBasemap(page);
    });

    test("an account with no age answer logs a price and is never asked its age", async ({ page }) => {
      const pageErrors: string[] = [];
      page.on("pageerror", (error) => pageErrors.push(error.message));
      const auth = await installAuthDoubles(page);
      const lane = await installLane(page);
      await page.goto("/");
      await auth.signedInAs("A");
      await page.goto(`/map?sel=${VENUE_ID}`);
      const pints = await submitPrice(page);
      await expect.poll(() => lane.state().successes).toBe(1);
      await expect(pints.locator(".composerMsg.error")).toHaveCount(0);
      await expect(page.getByRole("button", { name: /18 or over/ })).toHaveCount(0);
      await expect(page.getByText(/18 or over|Confirm your age/)).toHaveCount(0);
      expect(lane.posts).toHaveLength(1);
      expect(lane.state()).toMatchObject({ successes: 1, assertions: 0, priceSubmitPosts: 0, socialAccessReads: 0 });
      expect(pageErrors).toEqual([]);
      await page.screenshot({ path: test.info().outputPath("price-logged-without-age.png") });
    });
  });
}
