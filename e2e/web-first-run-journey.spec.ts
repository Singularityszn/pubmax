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
import { answerFromSoho, FIRST_RUN_TITLE, setFirstRunBudget } from "./helpers/firstRunJourney";
import { ACCOUNTS, installAuthDoubles, signInWithPassword } from "./helpers/authDoubles";

// The first-run journey on the web (lib/onboardingFlow.ts). A browser reaches
// it only from the chip /near offers a first-time visitor, under the answer the
// landing primary already gave (owner decision 16 Oct 2026); every deep link
// goes straight to its target, and a typed or shared URL is still turned away
// at the edge (__tests__/onboardingWebDocument.test.ts). The native shell's own
// arrival is covered in e2e/mobile-first-run-onboarding.spec.ts.

// Under 768px the landing shows its phone hero, which carries the quiet /near
// door. Wider, the pour hero replaces it (components/landing/desktopPourHero.css).
const PHONE_HERO_MAX_WIDTH = 767;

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
// The planner opens for a guest. A first-run reader then signs in from the
// header and comes back to the same address with their choices. The real door
// matters: an account that arrives without it clears a guest's plan on purpose.
async function signInOnThePlanner(page: Page, auth: Awaited<ReturnType<typeof installAuthDoubles>>): Promise<void> {
  await expect(page.getByRole("heading", { level: 1, name: "Plan a night" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Where, how many, what budget" })).not.toHaveValue("");
  await page.locator(".authUserNav .authCompactTrigger:visible").click();
  await page.getByRole("link", { name: /^(More ways to sign in|Open full sign-in page)$/ }).click();
  await expect(page).toHaveURL(/\/login\?/);
  await signInWithPassword(page, auth, "A");
  await expect(page).toHaveURL(/\/plan\?/);
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem("pubmax:tab-account-owner:v1"))).toBe(ACCOUNTS.A.id);
}

async function openJourneyFromTheApp(page: Page): Promise<void> {
  const phone = (page.viewportSize()?.width ?? 1280) <= PHONE_HERO_MAX_WIDTH;
  const chip = page.getByRole("link", { name: NEAR_FIRST_RUN_CHIP_NAME, exact: true });
  if (phone) {
    // A query keeps the landing on a touch phone too.
    await page.goto("/?home=1");
    const primary = heroPrimary(page);
    await expect(primary).toHaveAttribute("href", LANDING_PRIMARY_HREF, { timeout: 30_000 });
    // Retry a dropped tap until the client-rendered chip is ready.
    await expect(async () => {
      if (await primary.isVisible()) await primary.click({ timeout: 1_000 });
      await expect(page).toHaveURL(/\/near\?locate=1/, { timeout: 1_000 });
      await expect(chip).toHaveAttribute("href", LANDING_FIRST_RUN_HREF, { timeout: 1_000 });
    }).toPass({ timeout: 30_000 });
  } else {
    await page.goto(LANDING_PRIMARY_HREF);
    await expect(chip).toHaveAttribute("href", LANDING_FIRST_RUN_HREF, { timeout: 30_000 });
  }
  await chip.click();
  await expect(page).toHaveURL(/\/onboarding\?start=web$/);
  await expect(page.getByRole("heading", { name: FIRST_RUN_TITLE })).toBeVisible();
}

// The area answer lands after the tap and before the onboarding payload. It
// names the area in the address, and it must not cancel the reader's way out.
const LATE_ANSWERS = [
  { mode: "pint", href: "/near?locate=1", pack: "/data/venues_slim.json" },
  { mode: "desk", href: "/near?mode=desk&locate=1", pack: "/data/london_desks/desks.json" },
] as const;

test.describe("one tap on New here", () => {
  test.use({ serviceWorkers: "block" });

  for (const size of SIZES) {
    for (const { mode, href, pack } of LATE_ANSWERS) {
      test(`beats a late ${mode} answer at ${size.name}`, async ({ page }) => {
        await page.setViewportSize({ width: size.width, height: size.height });
        await page.addInitScript(() => {
          Object.defineProperty(navigator, "geolocation", {
            configurable: true,
            value: { getCurrentPosition: (_ok: unknown, fail: (e: { code: number; PERMISSION_DENIED: number }) => void) => fail({ code: 1, PERMISSION_DENIED: 1 }) },
          });
        });
        const packAsked = Promise.withResolvers<void>();
        const packSent = Promise.withResolvers<void>();
        const journeyAsked = Promise.withResolvers<void>();
        const journeySent = Promise.withResolvers<void>();
        await page.route((url) => url.pathname === pack, async (route) => {
          packAsked.resolve();
          await packSent.promise;
          await route.continue();
        });
        await page.route((url) => url.pathname === "/onboarding", async (route) => {
          journeyAsked.resolve();
          await journeySent.promise;
          await route.continue();
        });
        try {
          await page.goto(href);
          await packAsked.promise;
          await page.getByRole("link", { name: NEAR_FIRST_RUN_CHIP_NAME, exact: true }).click();
          await journeyAsked.promise;
          packSent.resolve();
          await expect(page).toHaveURL(/\/near\?.*patch=central/);
          await saveShot(page, `web-0-late-${mode}-${size.name}`);
          journeySent.resolve();
          await expect(page.getByRole("heading", { name: FIRST_RUN_TITLE })).toBeVisible();
          await expect(page).toHaveURL(/\/onboarding\?start=web$/);
          await saveShot(page, `web-0-tapped-${mode}-${size.name}`);
        } finally {
          packSent.resolve();
          journeySent.resolve();
        }
        // Back opens the same area, and the address still names it.
        await page.goBack();
        await expect(page).toHaveURL(/\/near\?.*patch=central/);
        await expect(page.getByRole("heading", { name: /around central London/ })).toBeVisible();
        await expect(page.getByLabel(mode === "pint" ? "Town or area" : "London area")).toHaveValue("central");
      });
    }
  }
});

for (const size of SIZES) {
  test(`the web journey asks why, answers from a patch and lands on the plan at ${size.name}`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: size.width, height: size.height });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openJourneyFromTheApp(page);
    await expectNoHorizontalOverflow(page);
    await saveShot(page, `web-1-london-${size.name}`);

    await expect(page.getByText("Your coordinates are never stored or sent.")).toBeVisible();
    await expect(page.locator(".firstRunPubCard")).toContainText(/The Crown Tavern\s*£\d+\.\d{2} a pint/);
    await expect(page.getByRole("link", { name: "Join free" })).toHaveAttribute("href", /mode=signup&from=%2Fnear$/);
    await expectTouchTarget(page.getByRole("button", { name: "Find pubs near me" }));

    await page.getByRole("button", { name: "Choose an area" }).click();
    const areas = page.getByRole("dialog", { name: "Where in London?" });
    await expect(areas.getByText("We use your location to rank nearby pubs and pick an area for your plan. Your coordinates are never stored or sent.")).toBeVisible();
    await expectTouchTarget(areas.getByRole("button", { name: "Use my location" }));
    await expectTouchTarget(areas.getByRole("button", { name: "Close" }));
    await saveShot(page, `web-2-areas-${size.name}`);
    await areas.getByRole("button", { name: /^Soho/ }).click();

    const confirm = page.getByRole("button", { name: "Keep this pub" });
    await expect(confirm).toBeVisible({ timeout: 45_000 });
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(/^£\d+\.\d{2} at .+\.$/);
    await expect(page.getByText(/Cheapest listed around Soho|Nearest priced pubs around Soho/)).toBeVisible();
    await expectTouchTarget(page.getByRole("button", { name: "Explore the map" }));
    await expectNoHorizontalOverflow(page);
    await saveShot(page, `web-3-result-${size.name}`);

    // The join ask names what it keeps, stands over the answer, and Not now
    // gives the same answer back.
    await page.getByRole("link", { name: "Join free" }).click();
    const join = page.getByRole("dialog", { name: "Make it yours" });
    await expect(join).toBeVisible({ timeout: 30_000 });
    await expect(page).toHaveURL(/\/login\?mode=signup&from=%2Fnear%3Fpatch%3Dsoho$/);
    await saveShot(page, `web-4-join-${size.name}`);
    await join.getByRole("button", { name: "Not now" }).click();
    await expect(confirm).toBeVisible();

    await page.getByRole("button", { name: "Set a budget" }).click();
    await expect(page.getByRole("heading", { name: "What's a fair pint to you?" })).toBeVisible();
    await expect(page.getByText("Your budget is saved on this device. When you plan a night, it goes in the planner link and to our server.")).toBeVisible();
    const next = page.getByRole("button", { name: "Continue" });
    await expect(next).toBeDisabled();
    const six = page.getByRole("button", { name: "£6 or less" });
    await expectTouchTarget(six);
    await six.click();
    await expect(six).toHaveAttribute("aria-pressed", "true");
    await expect.poll(() => page.evaluate(() => window.localStorage.getItem("pubmax:onboarding:budget:v1"))).toBe("six");
    await next.click();
    await expect(page.getByText(/pubs? within a \d+ minute walk comes? in at £6 or less\./)).toBeVisible();

    await page.getByRole("button", { name: "Choose a Pub Pal" }).click();
    await expect(page.getByRole("heading", { name: "Pick your Pub Pal." })).toBeVisible();
    await saveShot(page, `web-5-companion-${size.name}`);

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

      await answerFromSoho(page);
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
    await page.getByRole("button", { name: "Find pubs near me" }).click();
    await setFirstRunBudget(page, "£6 or less");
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
    await page.getByRole("button", { name: "Find pubs near me" }).click();

    await expect(page.getByRole("button", { name: "Keep this pub" })).toBeVisible({ timeout: 45_000 });
    await expect(page.getByText(/Cheapest listed near you|Nearest priced pubs near you/)).toBeVisible();
    // No budget, so no count is made.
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
    await page.getByRole("button", { name: "Find pubs near me" }).click();

    await expect(page.getByText("No location, no problem. Pick where you're drinking.")).toBeVisible();
    await expect(page.getByRole("list", { name: "London areas" })).toBeVisible();
  });
});

test("a typed visit is still turned away, and the start mark alone does not let a stranger in", async ({ page }) => {
  await page.goto("/onboarding?start=web");
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("heading", { name: FIRST_RUN_TITLE })).toHaveCount(0);
});

test("a web visit without the start mark returns home and writes nothing", async ({ page }) => {
  await page.goto("/about");
  // A same-origin document navigation, which is what the edge lets through.
  await page.evaluate(() => window.location.assign(new URL("/onboarding", window.location.href).href));
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("heading", { name: FIRST_RUN_TITLE })).toHaveCount(0);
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
  await page.goto("/?home=1");
  await expect(heroPrimary(page)).toHaveAttribute("href", LANDING_PRIMARY_HREF);
  await heroPrimary(page).click();
  await expect(page).toHaveURL(/\/near\?locate=1(?:&patch=[^&]+)?$/);
  await expect(page.getByRole("heading", { name: FIRST_RUN_TITLE })).toHaveCount(0);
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
  await expect(page.getByRole("heading", { name: FIRST_RUN_TITLE })).toHaveCount(0);
  expect(await page.evaluate(() => window.localStorage.getItem("pubmax-tour-v2-done"))).toBeNull();
});
