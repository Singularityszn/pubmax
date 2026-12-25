import { expect, test, type Page } from "@playwright/test";

import { ANALYTICS_CONSENT_STORAGE_KEY } from "@/lib/analyticsIdentity";

import { answerFirstRunQuestions } from "./helpers/firstRunJourney";
import { installNativeOnboardingResume } from "./helpers/nativeShell";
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
