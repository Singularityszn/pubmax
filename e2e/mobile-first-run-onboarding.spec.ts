import { expect, test, type Page } from "@playwright/test";

import { ANALYTICS_CONSENT_STORAGE_KEY } from "@/lib/analyticsIdentity";

import { answerFirstRunQuestions, FIRST_RUN_TITLE } from "./helpers/firstRunJourney";
import { installNativeOnboardingResume, installNativeShell } from "./helpers/nativeShell";
import { pinLondonEvening } from "./helpers/planFirstPint";
import { signInForPlanner } from "./helpers/authDoubles";

const VIEWPORT = { width: 390, height: 844 };

// A native boot on a deep link stamps the session entry mark once it hydrates
// (components/native/EntryBootStamp.tsx). A spec that clears sessionStorage
// before that stamp lands races it: a late stamp makes the next boot at "/" an
// in-session arrival, which rightly stays on the landing page.
async function waitForDeepLinkBootStamp(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(
    () => window.sessionStorage.getItem("pubmax:entryDecision:consumed:v1"),
  )).toBe("1");
}

// Relaunching the app opens a fresh WebView session. A plain goto in the same
// tab keeps sessionStorage, and a root arrival with the session entry mark set
// is an in-app home tap that rightly stays on the landing page.
async function relaunchNativeShell(page: Page): Promise<void> {
  await page.evaluate(() => window.sessionStorage.clear());
  await page.goto("/");
}

test("native first run with analytics decided hands one useful Plan to the planner", async ({ page }) => {
  test.setTimeout(90_000);
  await pinLondonEvening(page, 20);
  await page.setViewportSize(VIEWPORT);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await installNativeOnboardingResume(page);
  await page.addInitScript((key) => localStorage.setItem(key, "denied"), ANALYTICS_CONSENT_STORAGE_KEY);
  // "Plan my night" lands on the planner, which opens for an account with a handle.
  await signInForPlanner(page);
  // Establish the app origin on an ordinary deep link before clearing state.
  // addInitScript runs for every document, so cleanup there would erase the
  // first-run marker on the second boot.
  await page.goto("/about");
  await waitForDeepLinkBootStamp(page);
  await page.evaluate(() => {
    window.localStorage.removeItem("pubmax:nativeFirstRun:routed:v1");
    window.localStorage.removeItem("pubmax:preferredCity:v1");
    window.localStorage.removeItem("pubmax:first-run-companion:v1");
    window.localStorage.removeItem("pubmax-tour-v1-done");
    window.sessionStorage.clear();
  });

  await page.goto("/");
  await expect(page).toHaveURL(/\/onboarding$/);

  await answerFirstRunQuestions(page);
  await page.getByRole("button", { name: /Pigeon/ }).click();
  await expect.poll(() => page.evaluate(() => window.localStorage.getItem("pubmax:first-run-companion:v1"))).toBe("pigeon");
  await page.getByRole("button", { name: "Plan my night" }).click();

  await expect(page).toHaveURL(/\/plan\?query=/);
  await expect(page.getByText("Balanced plan", { exact: true })).toHaveCount(0);
  const query = page.getByRole("textbox", { name: "Where, how many, what budget" });
  await expect(query).toHaveValue("Pubs in Soho, maximum £6 per pint");
  await expect(query).toBeEditable();

  // A completed native first run opens Explore on the next launch.
  await relaunchNativeShell(page);
  await expect(page).toHaveURL(/\/map#explore$/);
});

test("direct web onboarding redirects home without mutating onboarding state", async ({ page }) => {
  await page.goto("/about");
  await page.evaluate(() => {
    window.localStorage.setItem("pubmax:preferredCity:v1", "london");
    window.localStorage.setItem("pubmax:first-run-companion:v1", "fox");
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
  });

  await page.goto("/onboarding");
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("heading", { name: FIRST_RUN_TITLE })).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => ({
    city: window.localStorage.getItem("pubmax:preferredCity:v1"),
    companion: window.localStorage.getItem("pubmax:first-run-companion:v1"),
    tour: window.localStorage.getItem("pubmax-tour-v1-done"),
  }))).toEqual({ city: "london", companion: "fox", tour: "1" });
});

test("a same-origin returning native onboarding visit redirects to Tonight without mutation", async ({ page }) => {
  await installNativeShell(page);
  await page.goto("/about");
  await waitForDeepLinkBootStamp(page);
  await page.evaluate(() => {
    window.localStorage.setItem("pubmax:nativeFirstRun:routed:v1", "1");
    window.localStorage.setItem("pubmax:preferredCity:v1", "london");
    window.localStorage.setItem("pubmax:first-run-companion:v1", "badger");
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.sessionStorage.clear();
  });

  // The proxy admits onboarding document navigation started by this origin.
  // A browser-initiated goto is correctly rejected before the native gate runs.
  await page.evaluate(() => window.location.assign(new URL("/onboarding", window.location.origin).href));
  await expect(page).toHaveURL(/\/tonight$/);
  await expect(page.getByRole("heading", { name: FIRST_RUN_TITLE })).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => ({
    city: window.localStorage.getItem("pubmax:preferredCity:v1"),
    companion: window.localStorage.getItem("pubmax:first-run-companion:v1"),
    tour: window.localStorage.getItem("pubmax-tour-v1-done"),
  }))).toEqual({ city: "london", companion: "badger", tour: "1" });
});

test("Skip releases the onboarding prompt budget and opens Explore on relaunch", async ({ page }) => {
  await page.setViewportSize(VIEWPORT);
  await installNativeOnboardingResume(page);
  await page.addInitScript((key) => localStorage.setItem(key, "denied"), ANALYTICS_CONSENT_STORAGE_KEY);

  await page.goto("/");
  await expect(page).toHaveURL(/\/onboarding$/);
  await page.getByRole("button", { name: "Skip" }).click();
  await expect(page).toHaveURL(/\/tonight$/);
  await expect.poll(() => page.evaluate(
    () => window.sessionStorage.getItem("pubmax:prompt-budget:v1"),
  )).toBeNull();

  await relaunchNativeShell(page);
  await expect(page).toHaveURL(/\/map#explore$/);
});
