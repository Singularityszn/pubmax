import { expect, test, type Page, type Request } from "@playwright/test";

import { openPlanFromMobileMap } from "./helpers/mobileMapShell";
import { parsePosthogIngest } from "./helpers/posthogIngest";

const CONSENT_KEY = "pubmaxx:analytics-consent:v1";
const VIEWPORT = { width: 390, height: 844 };

test.use({ storageState: { cookies: [], origins: [] } });

type ObservedIngest = {
  request: Request;
  event: string | null;
  pathname: string | null;
};

// One capture request carries a batch, so it observes one entry per event.
function parseIngest(request: Request): ObservedIngest[] {
  const events = parsePosthogIngest(request);
  if (events.length === 0) return [{ request, event: null, pathname: null }];
  return events.map(({ event, properties }) => ({
    request,
    event,
    pathname: typeof properties.$pathname === "string"
      ? properties.$pathname
      : null,
  }));
}

async function prepareFirstVisit(page: Page): Promise<ObservedIngest[]> {
  const observed: ObservedIngest[] = [];
  await page.setViewportSize(VIEWPORT);
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await page.addInitScript(() => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.localStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
    // THE CARD WAITS FOR THE PRODUCT TO ANSWER (lib/consentAnswerMoment.ts).
    // These cases are about what the choice DOES, so the answer that ends the
    // wait is seeded; e2e/consent-after-first-answer.spec.ts owns the wait.
    window.sessionStorage.setItem("pubmax:consent-answer-moment:v1", "venue-sheet");
  });
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/ingest/")) {
      if (request.method() === "POST") observed.push(...parseIngest(request));
      else observed.push({ request, event: null, pathname: null });
    }
  });
  await page.route("**/ingest/**", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: "{}",
    });
  });
  return observed;
}

test("declining is remembered and sends nothing", async ({ page }) => {
  test.setTimeout(60_000);
  const ingestRequests = await prepareFirstVisit(page);
  await page.goto("/", { waitUntil: "domcontentloaded" });

  const prompt = page.getByLabel("Anonymous analytics choice");
  await expect(prompt).toBeVisible();
  await expect(prompt.getByText("PUBMAXX analytics show us what people use")).toBeVisible();

  for (const name of ["Allow", "No thanks"]) {
    const button = prompt.getByRole("button", { name, exact: true });
    const box = await button.boundingBox();
    expect(box?.height ?? 0, `${name} height`).toBeGreaterThanOrEqual(44);
  }

  expect(await prompt.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
  await prompt.getByRole("button", { name: "No thanks" }).click();

  await expect(prompt).toBeHidden();
  await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), CONSENT_KEY)).toBe("denied");
  expect(ingestRequests).toEqual([]);

  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(prompt).toBeHidden();
  expect(ingestRequests).toEqual([]);
});

test("accepting starts ingest, captures a route change, and does not ask again", async ({ page }) => {
  test.setTimeout(60_000);
  const ingestRequests = await prepareFirstVisit(page);
  await page.goto("/", { waitUntil: "domcontentloaded" });

  const prompt = page.getByLabel("Anonymous analytics choice");
  await prompt.getByRole("button", { name: "Allow" }).click();

  await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), CONSENT_KEY)).toBe("granted");
  await expect(prompt).toBeHidden();
  const pageviewPaths = () => ingestRequests
    .filter(({ event }) => event === "$pageview")
    .map(({ pathname }) => pathname);
  // PostHog is consent-lazy and loads its browser chunk only after this tap.
  // A cold production server under parallel Playwright workers can take longer
  // than the suite-wide 10s expectation budget without losing the pageview.
  await expect.poll(pageviewPaths, { timeout: 20_000 }).toContain("/");

  await page.getByRole("link", { name: "Privacy", exact: true }).click();
  await expect(page).toHaveURL(/\/privacy$/);
  await expect.poll(pageviewPaths).toContain("/privacy");

  await page.evaluate(() => {
    window.history.pushState(null, "", "/messages/private-thread");
  });
  await expect(page).toHaveURL(/\/messages\/private-thread$/);
  await expect.poll(pageviewPaths).toContain("/messages/[id]");
  expect(pageviewPaths()).not.toContain("/messages/private-thread");

  const firstMessagePageviewCount = pageviewPaths()
    .filter((pathname) => pathname === "/messages/[id]")
    .length;
  await page.evaluate(() => {
    window.history.pushState(null, "", "/messages/second-private-thread");
  });
  await expect.poll(() => pageviewPaths()
    .filter((pathname) => pathname === "/messages/[id]")
    .length).toBeGreaterThan(firstMessagePageviewCount);
  expect(pageviewPaths()).not.toContain("/messages/second-private-thread");

  await page.evaluate(() => {
    window.history.pushState(null, "", "/map");
  });
  await expect.poll(() => pageviewPaths()
    .filter((pathname) => pathname === "/map")
    .length).toBe(1);
  await page.evaluate(() => {
    window.history.pushState(null, "", "/admin");
  });
  await expect(page).toHaveURL(/\/admin$/);
  await page.evaluate(() => {
    window.history.pushState(null, "", "/map");
  });
  await expect.poll(() => pageviewPaths()
    .filter((pathname) => pathname === "/map")
    .length).toBe(2);
  expect(pageviewPaths()).not.toContain("/admin");

  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(prompt).toBeHidden();
});

test("rechecks consent when another prompt releases the budget", async ({ page }) => {
  test.setTimeout(60_000);
  await prepareFirstVisit(page);
  await page.addInitScript(() => {
    window.sessionStorage.setItem("pubmax:prompt-budget:v1", "identity-nudge");
  });
  await page.goto("/", { waitUntil: "domcontentloaded" });

  const prompt = page.getByLabel("Anonymous analytics choice");
  await page.evaluate(() => new Promise<void>((resolve) => {
    window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve()));
  }));
  await expect(prompt).toBeHidden();

  await page.evaluate(() => {
    window.sessionStorage.removeItem("pubmax:prompt-budget:v1");
    window.dispatchEvent(new Event("pubmax:prompt-budget"));
  });

  await expect(prompt).toBeVisible();
});

// A desktop map has no outing pill or dock at its foot, so it shows the same
// one-line row as any other route.
test("desktop map shows the one-line row", async ({ page }) => {
  test.setTimeout(60_000);
  await prepareFirstVisit(page);
  // A COLD map gives its lower edge to the First visit card alone, and consent
  // yields to it (lib/mapFirstVisitArrival.ts, e2e/mobile-map-first-visit.spec.ts).
  // This test is about the card beside the planning control, so the map has
  // already had its first visit.
  await page.addInitScript(() => {
    window.localStorage.setItem("pubmax:map-first-visit-arrival:v1", "dismissed");
  });
  // The desktop map's own location suggestion holds interruptive prompts until
  // it is answered (lib/mapLocationPrompt.ts), so it is answered here.
  await page.addInitScript(() => {
    window.sessionStorage.setItem("pubmax:citySuggestDismiss:v1", "1");
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/map", { waitUntil: "domcontentloaded" });

  const prompt = page.getByLabel("Anonymous analytics choice");
  await expect(prompt).toBeVisible({ timeout: 30_000 });
  const card = await prompt.boundingBox();
  const sentence = await prompt.locator("p").boundingBox();
  const allow = await prompt.getByRole("button", { name: "Allow" }).boundingBox();
  const decline = await prompt.getByRole("button", { name: "No thanks" }).boundingBox();
  expect(card && sentence && allow && decline).toBeTruthy();
  expect(card!.height).toBeLessThanOrEqual(56.5);
  expect(Math.abs(allow!.y - decline!.y)).toBeLessThanOrEqual(1);
  expect(Math.min(allow!.x, decline!.x)).toBeGreaterThanOrEqual(sentence!.x + sentence!.width - 1);
});

// ON THE PHONE MAP THE EXPLORE DOCK RISES ABOVE THE CARD
// (components/mobile/exploreMapDock.css): the two never overlap, and Plan
// stays reachable from the dock once the choice is made.
test("the phone map card sits clear of the Explore dock until the choice is made", async ({ page }) => {
  test.setTimeout(60_000);
  await prepareFirstVisit(page);
  // The map's first-visit arrival holds interruptive prompts while it is up
  // (lib/mapFirstVisitArrival.ts), so it is answered here.
  await page.addInitScript(() => {
    window.localStorage.setItem("pubmax:map-first-visit-arrival:v1", "dismissed");
  });
  await page.goto("/map", { waitUntil: "domcontentloaded" });

  const prompt = page.getByLabel("Anonymous analytics choice");
  const dock = page.locator(".exploreMapDock");
  await expect(prompt).toBeVisible({ timeout: 30_000 });
  await expect(dock).toBeVisible({ timeout: 30_000 });
  await expect(async () => {
    const card = await prompt.boundingBox();
    const controls = await dock.boundingBox();
    expect(card && controls).toBeTruthy();
    expect(controls!.y + controls!.height).toBeLessThanOrEqual(card!.y + 0.5);
  }).toPass({ timeout: 10_000 });

  await prompt.getByRole("button", { name: "No thanks", exact: true }).click();
  await expect(prompt).toHaveCount(0);
  await openPlanFromMobileMap(page);
  await expect(page.getByRole("heading", { name: "Plan a pub crawl" })).toBeVisible();
});
