import { fork } from "node:child_process";
import { once } from "node:events";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

import { expect, test, type Locator, type Page, type Request } from "@playwright/test";

import { E2E_SERVER_ENV } from "../playwright.config";

import {
  LANDING_FIRST_RUN_HREF,
  LANDING_NEAR_HREF as LANDING_PRIMARY_HREF,
  LANDING_NEAR_NAME as LANDING_PRIMARY_NAME,
  NEAR_FIRST_RUN_CHIP_NAME,
} from "./helpers/landingHero";
import { installAuthDoubles } from "./helpers/authDoubles";

// The first-run journey on the web (lib/onboardingFlow.ts). A browser reaches
// it only from the chip /near offers a first-time visitor, under the answer the
// landing primary already gave (owner decision 16 Oct 2026); every deep link
// goes straight to its target, and a typed or shared URL is still turned away
// at the edge (__tests__/onboardingWebDocument.test.ts). The native shell's own
// arrival is covered in e2e/mobile-first-run-onboarding.spec.ts.

const SIZES = [
  { name: "phone-390x844", width: 390, height: 844 },
  { name: "desktop-1440x900", width: 1440, height: 900 },
] as const;

const canonicalPriceTest = test.extend({
  baseURL: async ({ baseURL: harnessURL }, provide, testInfo) => {
    const server = fork(resolve("scripts/e2e/canonical-price-server.ts"), [], {
      execArgv: ["--import", "tsx"],
      env: { ...process.env, ...E2E_SERVER_ENV, ANTHROPIC_API_KEY: "", NODE_ENV: "production" },
      stdio: ["ignore", "inherit", "inherit", "ipc"],
    });
    const exited = once(server, "exit");
    try {
      const [ready] = await Promise.race([
        once(server, "message"),
        exited.then(([code]) => { throw new Error(`Canonical-price server exited before readiness (${code}).`); }),
      ]) as [{ baseURL: string; now: number }];
      await testInfo.attach("canonical-price-server", {
        body: JSON.stringify({ ...ready, ambientBaseURL: harnessURL }),
        contentType: "application/json",
      });
      await provide(ready.baseURL);
    } finally {
      server.kill();
      await exited;
    }
  },
  storageState: async ({ baseURL }, provide, testInfo) => {
    const state = testInfo.project.use.storageState;
    if (!state || typeof state === "string") throw new Error("The journey requires the harness browser state.");
    await provide({ ...state, origins: state.origins.map((origin) => ({ ...origin, origin: baseURL! })) });
  },
});

function isPlanGeneration(request: Request): boolean {
  return request.url().includes("/api/plans/generate") && request.method() === "POST";
}

function watchPlanGeneration(page: Page): Request[] {
  const requests: Request[] = [];
  page.on("request", (request) => { if (isPlanGeneration(request)) requests.push(request); });
  return requests;
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(() => Math.max(
    document.documentElement.scrollWidth - window.innerWidth,
    document.body.scrollWidth - window.innerWidth,
  ))).toBeLessThanOrEqual(1);
}

async function expectTouchTarget(locator: Locator): Promise<void> {
  await expect(locator).toBeVisible();
  const box = await locator.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.width).toBeGreaterThanOrEqual(44);
  expect(box!.height).toBeGreaterThanOrEqual(44);
}

async function saveShot(page: Page, name: string): Promise<void> {
  if (!process.env.PUBMAX_RESET_SHOTS) return;
  await mkdir("artifacts/screenshots/onboarding", { recursive: true });
  await writeFile(`artifacts/screenshots/onboarding/${name}.png`, await page.screenshot({ fullPage: false }));
}

function heroPrimary(page: Page): Locator {
  return page.locator(".lpHero .screenSecondary").getByRole("link", { name: LANDING_PRIMARY_NAME });
}

/**
 * Arrive the way a first-time visitor does: a fresh browser taps the landing
 * hero's primary, is answered on /near, and takes the chip offered there.
 */
// The planner opens for an account with a handle. A first-run reader signs in
// on its door and comes back to the same address with their choices.
async function signInOnThePlanner(page: Page, auth: Awaited<ReturnType<typeof installAuthDoubles>>): Promise<void> {
  await expect(page.getByRole("heading", { level: 1, name: "Sign in to plan a crawl" })).toBeVisible();
  await auth.signedInAs("A");
  await page.reload();
}

async function openJourneyFromTheApp(page: Page): Promise<void> {
  await page.goto("/");
  const primary = heroPrimary(page);
  await expect(primary).toHaveAttribute("href", LANDING_PRIMARY_HREF, { timeout: 30_000 });
  const chip = page.getByRole("link", { name: NEAR_FIRST_RUN_CHIP_NAME, exact: true });
  // Retry a dropped tap until the client-rendered chip is ready.
  await expect(async () => {
    if (await primary.isVisible()) await primary.click({ timeout: 1_000 });
    await expect(page).toHaveURL(/\/near\?locate=1/, { timeout: 1_000 });
    await expect(chip).toHaveAttribute("href", LANDING_FIRST_RUN_HREF, { timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  // The nearby answer can still replace its patch URL. Retry the chip tap
  // until the onboarding gate opens, without tapping after the chip leaves.
  await expect(async () => {
    if (await chip.isVisible()) await chip.click({ timeout: 1_000 });
    await expect(page).toHaveURL(/\/onboarding\?start=web$/, { timeout: 1_000 });
    await expect(page.getByRole("heading", { name: "London is ready." })).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
}

test.describe("with analytics undecided", () => {
  test.use({ storageState: { cookies: [], origins: [] }, serviceWorkers: "block" });

  test("keeps the Soho price readable at 390x844 with consent open", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openJourneyFromTheApp(page);
    const consent = page.getByLabel("Anonymous analytics choice");
    await expect(consent).toBeVisible();
    await page.getByRole("button", { name: "Use London" }).click();
    await page.getByRole("button", { name: "£5 or less" }).click();
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByRole("button", { name: "Pick a London patch instead" }).click();
    await page.getByRole("button", { name: "Soho", exact: true }).click();

    const result = page.getByRole("heading", { name: /^£\d+\.\d{2} at .+/ });
    await expect(result).toBeInViewport({ ratio: 1 });
    await expect(page.locator(".firstRunPanelInner > .firstRunPermissionNote").first())
      .toBeInViewport({ ratio: 1 });
    const keepPub = page.getByRole("button", { name: "Keep this pub" });
    await expect(keepPub).toBeInViewport({ ratio: 1 });
    await keepPub.click({ trial: true });
    await expect(consent).toBeInViewport({ ratio: 1 });
    const artwork = page.locator(".firstRunFigureHero");
    await expect(artwork).toBeHidden();

    await consent.getByRole("button", { name: "No thanks" }).click();
    await expect(artwork).toBeInViewport({ ratio: 1 });
  });
});

for (const size of SIZES) {
  test(`the web journey asks why, answers from a patch and lands on the plan at ${size.name}`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: size.width, height: size.height });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openJourneyFromTheApp(page);
    await expectNoHorizontalOverflow(page);
    await saveShot(page, `web-1-london-${size.name}`);

    await page.getByRole("button", { name: "Use London" }).click();
    await expect(page.getByRole("heading", { name: "What's a fair pint to you?" })).toBeVisible();
    await expect(page.getByText("We use this to count the pubs near you that come in under it.")).toBeVisible();
    await expect(page.getByText("Your budget is saved on this device. When you plan a night, it goes in the planner link and to our server.")).toBeVisible();
    const next = page.getByRole("button", { name: "Continue" });
    await expect(next).toBeDisabled();
    await saveShot(page, `web-2-budget-${size.name}`);
    const six = page.getByRole("button", { name: "£6 or less" });
    await expectTouchTarget(six);
    await six.click();
    await expect(six).toHaveAttribute("aria-pressed", "true");
    await expect(next).toBeEnabled();
    await expect.poll(() => page.evaluate(() => window.localStorage.getItem("pubmax:onboarding:budget:v1"))).toBe("six");
    await saveShot(page, `web-3-budget-chosen-${size.name}`);
    await next.click();

    // The location ask has its own screen and its own reason, and nothing has
    // asked the browser yet.
    await expect(page.getByRole("heading", { name: "Find the cheapest pint near you." })).toBeVisible();
    await expect(page.getByText("We use your location to rank nearby pubs and pick an area for your plan. Your coordinates are never stored or sent.")).toBeVisible();
    await expectTouchTarget(page.getByRole("button", { name: "Use my location" }));
    await saveShot(page, `web-4-location-${size.name}`);

    await page.getByRole("button", { name: "Pick a London patch instead" }).click();
    await saveShot(page, `web-5-patches-${size.name}`);
    await page.getByRole("button", { name: "Soho" }).click();

    const confirm = page.getByRole("button", { name: "Keep this pub" });
    await expect(confirm).toBeVisible({ timeout: 45_000 });
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(/^£\d+\.\d{2} at .+\.$/);
    await expect(page.getByText(/Cheapest listed around Soho|Nearest priced pubs around Soho/)).toBeVisible();
    await expect(page.getByText(/pubs? within a \d+ minute walk comes? in at £6 or less\./)).toBeVisible();
    await expect(page.getByText(/Pub list refreshed/)).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await saveShot(page, `web-6-result-${size.name}`);

    await page.getByRole("button", { name: "Choose a Pub Pal" }).click();
    await expect(page.getByRole("heading", { name: "Pick your Pub Pal." })).toBeVisible();
    const progress = page.getByRole("progressbar", { name: "Onboarding progress" });
    await expect(progress).toHaveAttribute("aria-valuenow", "5");
    await expect(progress).toHaveAttribute("aria-valuemax", "5");
    await saveShot(page, `web-7-companion-${size.name}`);

    await page.getByRole("button", { name: "Plan my night" }).click();
    await expect(page).toHaveURL(/\/plan\?query=/);
    const arrival = new URL(page.url());
    expect(arrival.searchParams.get("query")).toBe("Pubs in Soho, maximum £6 per pint");
    expect(arrival.searchParams.get("from")).toBe("onboarding");
    await expect(page.getByText("Balanced plan", { exact: true })).toHaveCount(0);
  });
}

// The tab's handoff is optional restoration. When the browser refuses to hold
// it, Plan my night still opens on the choices the reader just made, and an
// older handoff left in the tab never stands in for them.
const HANDOFF_KEY = "pubmax:onboarding:planner-handoff:v1";
const REFUSAL_KEY = "pubmax:e2e:planner-handoff-refusal";
const SOHO_AT_SIX = "Pubs in Soho, maximum £6 per pint";
const HANDOFF_CASES = [
  { name: "writable storage", refuse: false, prior: false },
  { name: "a refused handoff write", refuse: true, prior: false },
  { name: "a refused replacement of an older handoff", refuse: true, prior: true },
] as const;

for (const size of SIZES) {
  for (const handoffCase of HANDOFF_CASES) {
    test(`Plan my night keeps the reader's choices with ${handoffCase.name} at ${size.name}`, async ({ page }) => {
      test.setTimeout(120_000);
      await page.setViewportSize({ width: size.width, height: size.height });
      await page.emulateMedia({ reducedMotion: "reduce" });
      // Only the one write the journey makes is refused. Every other key, and
      // every read, still works. The refusal records what the tab held at
      // that moment, so the test proves it ran and the older handoff was there.
      await page.addInitScript(({ handoffKey, refusalKey, refuse }) => {
        const setItem = Storage.prototype.setItem;
        Object.defineProperty(window, "__seedPlannerHandoff", {
          value: (raw: string) => setItem.call(window.sessionStorage, handoffKey, raw),
        });
        if (!refuse) return;
        Storage.prototype.setItem = function (key: string, value: string) {
          if (this === window.sessionStorage && key === handoffKey) {
            setItem.call(this, refusalKey, JSON.stringify({ refused: value, held: this.getItem(handoffKey) }));
            throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
          }
          return setItem.call(this, key, value);
        };
      }, { handoffKey: HANDOFF_KEY, refusalKey: REFUSAL_KEY, refuse: handoffCase.refuse });
      const auth = await installAuthDoubles(page, { analyticsConsent: "pending" });
      await openJourneyFromTheApp(page);

      const prior = JSON.stringify({ nightArea: "clapham", patch: null, budget: "five", at: Date.now() });
      if (handoffCase.prior) {
        await page.evaluate((raw) => (window as unknown as { __seedPlannerHandoff(raw: string): void }).__seedPlannerHandoff(raw), prior);
        expect(await page.evaluate((key) => window.sessionStorage.getItem(key), HANDOFF_KEY)).toBe(prior);
      }

      await page.getByRole("button", { name: "Use London" }).click();
      await page.getByRole("button", { name: "£6 or less" }).click();
      await page.getByRole("button", { name: "Continue" }).click();
      await page.getByRole("button", { name: "Pick a London patch instead" }).click();
      await page.getByRole("button", { name: "Soho" }).click();
      await page.getByRole("button", { name: "Choose a Pub Pal" }).click({ timeout: 45_000 });
      const fox = page.getByRole("button", { name: /^Fox/ });
      await fox.click();
      await expect(fox).toHaveAttribute("aria-pressed", "true");
      const generations = watchPlanGeneration(page);
      await page.getByRole("button", { name: "Plan my night" }).click();

      await expect(page).toHaveURL(/\/plan\?/);
      const arrival = new URL(page.url());
      expect(arrival.searchParams.get("query")).toBe(SOHO_AT_SIX);
      expect(arrival.searchParams.get("from")).toBe("onboarding");
      await signInOnThePlanner(page, auth);
      const query = page.getByRole("textbox", { name: "Where, how many, what budget" });
      await expect(query).toHaveValue(SOHO_AT_SIX);
      await expect(query).toBeEditable();
      expect(generations).toHaveLength(0);
      const generated = page.waitForRequest(isPlanGeneration);
      await page.getByRole("button", { name: "Plan it", exact: true }).click();
      const request = await generated;
      expect(request.postDataJSON().query).toBe(SOHO_AT_SIX);

      const after = await page.evaluate(({ handoffKey, refusalKey }) => ({
        held: window.sessionStorage.getItem(handoffKey),
        refusal: window.sessionStorage.getItem(refusalKey),
        companion: window.localStorage.getItem("pubmax:first-run-companion:v1"),
        budget: window.localStorage.getItem("pubmax:onboarding:budget:v1"),
      }), { handoffKey: HANDOFF_KEY, refusalKey: REFUSAL_KEY });
      expect(after).toMatchObject({ held: null, companion: "fox", budget: "six" });
      if (handoffCase.refuse) {
        const refusal = JSON.parse(after.refusal ?? "null") as { refused: string; held: string | null } | null;
        expect(refusal).not.toBeNull();
        expect(JSON.parse(refusal!.refused)).toMatchObject({ patch: { lat: 51.5136, lng: -0.1365 }, budget: "six" });
        expect(refusal!.held).toBe(handoffCase.prior ? prior : null);
      } else {
        expect(after.refusal).toBeNull();
      }
    });
  }
}

test.describe("with location allowed", () => {
  test.use({ geolocation: { latitude: 51.5136, longitude: -0.1365 }, permissions: ["geolocation"] });

  canonicalPriceTest("carries a located Soho area and per-pint cap into an explicitly requested walk", async ({ page }) => {
    test.setTimeout(120_000);
    const auth = await installAuthDoubles(page, { analyticsConsent: "pending" });
    await openJourneyFromTheApp(page);
    await page.getByRole("button", { name: "Use London" }).click();
    await page.getByRole("button", { name: "£6 or less" }).click();
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByRole("button", { name: "Use my location" }).click();
    const generations = watchPlanGeneration(page);
    await page.getByRole("button", { name: "Make a walking plan" }).click();
    await expect(page).toHaveURL(/\/plan\?query=/);
    const arrival = new URL(page.url());
    expect(arrival.searchParams.get("query")).toBe("Pubs in Piccadilly & Soho, maximum £6 per pint");
    expect(arrival.searchParams.get("from")).toBe("onboarding");
    await signInOnThePlanner(page, auth);
    const query = page.getByRole("textbox", { name: "Where, how many, what budget" });
    await expect(query).toHaveValue(arrival.searchParams.get("query")!);
    await expect(query).toBeEditable();
    expect(generations).toHaveLength(0);
    expect(await page.evaluate(() => localStorage.getItem("pubmax:first-run-companion:v1"))).toBeNull();
    const explicitQuery = "3 pubs in Piccadilly & Soho, maximum £6 per pint";
    await query.fill(explicitQuery);
    const generated = page.waitForRequest(isPlanGeneration);
    await page.getByRole("button", { name: "Plan it", exact: true }).click();
    const request = await generated;
    expect(request.postDataJSON().query).toBe(explicitQuery);
    const response = await request.response();
    expect(response).not.toBeNull();
    const result = await response!.json();
    expect(response!.status(), JSON.stringify(result)).toBe(200);
    expect(result.code).not.toBe("NIGHT_AREA_REQUIRED");
    expect(result.inferredContext).toMatchObject({ nightArea: "piccadilly-soho", budgetLimitPence: null });
    expect(result.budgetSummary).toMatchObject({ limitPence: null, withinLimit: null });
    expect(result.stops).toHaveLength(3);
    for (const stop of result.stops) {
      expect(stop.estimatedPintPricePence).toBeGreaterThan(0);
      expect(stop.estimatedPintPricePence).toBeLessThanOrEqual(600);
    }
    const storage = await page.evaluate(() => JSON.stringify({ local: { ...localStorage }, session: { ...sessionStorage } }));
    expect(storage).not.toContain("51.5136");
    expect(storage).not.toContain("-0.1365");
  });

  test("answers from where the reader stands and keeps the first pub without a Pal", async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 390, height: 844 });
    await openJourneyFromTheApp(page);
    await page.getByRole("button", { name: "Use London" }).click();
    await page.getByRole("button", { name: "No limit" }).click();
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByRole("button", { name: "Use my location" }).click();

    await expect(page.getByRole("button", { name: "Keep this pub" })).toBeVisible({ timeout: 45_000 });
    await expect(page.getByText(/Cheapest listed near you|Nearest priced pubs near you/)).toBeVisible();
    // No limit, so no count is made.
    await expect(page.getByText(/come in at/)).toHaveCount(0);
    const generations = watchPlanGeneration(page);
    await page.getByRole("button", { name: "Keep this pub" }).click();
    await expect(page).toHaveURL(/\/map\?.*sel=/);
    const selected = new URL(page.url()).searchParams.get("sel");
    const accepted = await page.evaluate(() => JSON.parse(sessionStorage.getItem("pubmax:planning-intent:v1") ?? "null"));
    expect(accepted).toMatchObject({ acceptedVenueId: selected, cityId: "london" });
    expect(await page.evaluate(() => localStorage.getItem("pubmax:planning-intent:v1"))).toBeNull();
    expect(await page.evaluate(() => localStorage.getItem("pubmax:first-run-companion:v1"))).toBeNull();
    expect(generations).toHaveLength(0);
  });
});

test.describe("with location refused", () => {
  test("says so in plain words and offers the patches", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "geolocation", {
        configurable: true,
        value: {
          getCurrentPosition: (_ok: unknown, fail: (e: { code: number; PERMISSION_DENIED: number }) => void) =>
            fail({ code: 1, PERMISSION_DENIED: 1 }),
        },
      });
    });
    await openJourneyFromTheApp(page);
    await page.getByRole("button", { name: "Use London" }).click();
    await page.getByRole("button", { name: "£7 or less" }).click();
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByRole("button", { name: "Use my location" }).click();

    await expect(page.getByText("No location, no problem. Pick where you're drinking.")).toBeVisible();
    await expect(page.getByRole("group", { name: /pick where you.re drinking/i })).toBeVisible();
  });
});

test("on a short phone each step opens at the top with the progress bar and Skip in view", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await openJourneyFromTheApp(page);
  const useLondon = page.getByRole("button", { name: "Use London" });
  const stage = page.locator(".firstRunStage");
  await expect(useLondon).toBeInViewport({ ratio: 1 });
  await expect(page.locator(".firstRunAreaList article")).toHaveCount(0);
  await expect(page.getByText("PUBMAXX reviewed", { exact: true })).toHaveCount(0);
  const londonCopy = page.locator(".firstRunLead");
  await londonCopy.scrollIntoViewIfNeeded();
  await expect(londonCopy).toBeInViewport({ ratio: 1 });
  const copyBox = await londonCopy.boundingBox();
  const actionBox = await useLondon.boundingBox();
  expect(copyBox).not.toBeNull();
  expect(actionBox).not.toBeNull();
  expect(copyBox!.y + copyBox!.height).toBeLessThanOrEqual(actionBox!.y);
  const overflows = await stage.evaluate((node) => node.scrollHeight > node.clientHeight);
  if (overflows) {
    await expect.poll(() => stage.evaluate((node) => node.scrollTop)).toBeGreaterThan(0);
  }
  await expect(useLondon).toBeInViewport({ ratio: 1 });
  await useLondon.click();

  await expect(page.getByRole("heading", { name: "What's a fair pint to you?" })).toBeVisible();
  await expect.poll(() => stage.evaluate((node) => node.scrollTop)).toBe(0);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  await expect(page.getByRole("progressbar", { name: "Onboarding progress" })).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole("button", { name: "Skip" })).toBeInViewport({ ratio: 1 });
});

test("a typed visit is still turned away, and the start mark alone does not let a stranger in", async ({ page }) => {
  await page.goto("/onboarding?start=web");
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("heading", { name: "London is ready." })).toHaveCount(0);
});

test("a web visit without the start mark returns home and writes nothing", async ({ page }) => {
  await page.goto("/about");
  // A same-origin document navigation, which is what the edge lets through.
  await page.evaluate(() => window.location.assign(new URL("/onboarding", window.location.href).href));
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("heading", { name: "London is ready." })).toHaveCount(0);
  expect(await page.evaluate(() => window.localStorage.getItem("pubmax:onboarding:budget:v1"))).toBeNull();
});

test("Skip records the mark and lands where the hero was going, which a returning visitor then takes", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "geolocation", {
      configurable: true,
      value: { getCurrentPosition: () => {} },
    });
  });
  await openJourneyFromTheApp(page);
  await page.getByRole("button", { name: "Skip" }).click();

  await expect(page).toHaveURL(/\/near\?locate=1(?:&patch=[^&]+)?$/);
  expect(await page.evaluate(() => window.localStorage.getItem("pubmax-tour-v2-done"))).toBe("1");
  // The offer was taken, so /near stops making it.
  await expect(page.getByRole("link", { name: NEAR_FIRST_RUN_CHIP_NAME, exact: true })).toHaveCount(0);

  // Back on the landing, the mark sends the same tap straight to /near. The
  // hydrated door is pinned in __tests__/landingPrimaryDoor.test.tsx.
  await page.goto("/");
  await expect(heroPrimary(page)).toHaveAttribute("href", LANDING_PRIMARY_HREF);
  await heroPrimary(page).click();
  await expect(page).toHaveURL(/\/near\?locate=1(?:&patch=[^&]+)?$/);
  await expect(page.getByRole("heading", { name: "London is ready." })).toHaveCount(0);
});

test("a first-time visitor's deep link goes straight to its target", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "geolocation", {
      configurable: true,
      value: { getCurrentPosition: () => {} },
    });
  });
  await page.goto("/near?patch=soho&locate=1");
  await expect(page).toHaveURL(/\/near\?patch=soho&locate=1/);
  await expect(page.locator(".nmnCard").first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("heading", { name: "London is ready." })).toHaveCount(0);
  expect(await page.evaluate(() => window.localStorage.getItem("pubmax-tour-v2-done"))).toBeNull();
});
