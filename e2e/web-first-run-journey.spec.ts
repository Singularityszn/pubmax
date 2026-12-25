import { mkdir, writeFile } from "node:fs/promises";

import { expect, test, type Locator, type Page, type Request } from "@playwright/test";

import {
  LANDING_FIRST_RUN_HREF,
  LANDING_NEAR_HREF as LANDING_PRIMARY_HREF,
  LANDING_NEAR_NAME as LANDING_PRIMARY_NAME,
  NEAR_FIRST_RUN_CHIP_NAME,
} from "./helpers/landingHero";
import { answerFromSoho, FIRST_RUN_TITLE } from "./helpers/firstRunJourney";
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

const SOHO_AT_SIX = "Pubs in Soho, maximum £6 per pint";

for (const size of SIZES) {
  test(`Plan my night keeps the reader's choices at ${size.name}`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: size.width, height: size.height });
    await page.emulateMedia({ reducedMotion: "reduce" });
    const auth = await installAuthDoubles(page, { analyticsConsent: "pending" });
    await openJourneyFromTheApp(page);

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

    const after = await page.evaluate(() => ({
      companion: window.localStorage.getItem("pubmax:first-run-companion:v1"),
      budget: window.localStorage.getItem("pubmax:onboarding:budget:v1"),
    }));
    expect(after).toEqual({ companion: "fox", budget: "six" });
  });
}
