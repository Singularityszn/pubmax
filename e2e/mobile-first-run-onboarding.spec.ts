import { mkdir, writeFile } from "node:fs/promises";

import { expect, test, type Locator, type Page } from "@playwright/test";

import { NATIVE_PUSH_PROMPT_COPY } from "@/lib/nativePushPrompt";
import { ANALYTICS_CONSENT_STORAGE_KEY } from "@/lib/analyticsIdentity";

import { answerFirstRunQuestions } from "./helpers/firstRunJourney";
import { installNativeOnboardingResume, installNativeShell } from "./helpers/nativeShell";
import {
  installSuccessfulPlanRoute,
  isMarkedDocument,
  markDocument,
} from "./helpers/nativePushJourney";
import { pinLondonEvening } from "./helpers/planFirstPint";
import { signInForPlanner } from "./helpers/authDoubles";

const VIEWPORT = { width: 390, height: 844 };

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
  await writeFile(
    `artifacts/screenshots/onboarding/${name}.png`,
    await page.screenshot({ fullPage: false }),
  );
}

// A native boot on a deep link stamps the session entry mark once it hydrates
// (components/native/EntryBootStamp.tsx). A spec that clears sessionStorage
// before that stamp lands races it: a late stamp makes the next boot at "/" an
// in-session arrival, which rightly stays on the landing page.
async function waitForDeepLinkBootStamp(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(
    () => window.sessionStorage.getItem("pubmax:entryDecision:consumed:v1"),
  )).toBe("1");
}

// The push ask never paints on a phone-width map, and comes back on the next
// route (lib/promptBudget.ts, routeOwnsScreenFoot, #1656). The qualifying action
// is held in this live document, so the next route is reached in the app, never
// by a fresh boot.
async function expectPushAskOnNextRoute(page: Page): Promise<void> {
  const ask = page.getByRole("dialog", { name: NATIVE_PUSH_PROMPT_COPY.title });
  await expect(ask).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("heading", { name: "Plan a pub crawl" })).toBeHidden();
  await markDocument(page);
  await page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: "Vibes" }).click();
  await expect(page).toHaveURL(/\/tonight$/);
  expect(await isMarkedDocument(page)).toBe(true);
  await expect(ask).toBeVisible();
  await expect(page.getByText(NATIVE_PUSH_PROMPT_COPY.body)).toBeVisible();
}

// Relaunching the app opens a fresh WebView session. A plain goto in the same
// tab keeps sessionStorage, and a root arrival with the session entry mark set
// is an in-app home tap that rightly stays on the landing page.
async function relaunchNativeShell(page: Page): Promise<void> {
  await page.evaluate(() => window.sessionStorage.clear());
  await page.goto("/");
}

for (const theme of ["light", "dark"] as const) {
  test(`first-run onboarding is composed at 390x844 in ${theme}`, async ({ page }) => {
    await page.setViewportSize(VIEWPORT);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await installNativeOnboardingResume(page);
    await page.addInitScript((initialTheme) => {
      window.localStorage.setItem("pubmax-theme", initialTheme);
    }, theme);

    const response = await page.goto("/");
    expect(response?.status()).toBe(200);
    await expect(page).toHaveURL(/\/onboarding$/);
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await expect(page.getByRole("heading", { name: "London is ready." })).toBeVisible();
    await expect(page.locator(".firstRunLead")).toBeVisible();
    await expect(page.locator(".firstRunAreaList article")).toHaveCount(0);
    await expect(page.getByRole("navigation", { name: "Primary" })).toBeHidden();
    await expect(page.getByRole("dialog", { name: NATIVE_PUSH_PROMPT_COPY.title })).toHaveCount(0);
    await expectTouchTarget(page.getByRole("button", { name: "Use London" }));
    await expectTouchTarget(page.getByRole("button", { name: "Skip" }));
    await expect(page.getByRole("button", { name: "Use London" })).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole("button", { name: "Skip" })).toBeInViewport({ ratio: 1 });
    await expectNoHorizontalOverflow(page);
    await saveShot(page, `london-${theme}-390`);

    await answerFirstRunQuestions(page);
    const cat = page.getByRole("button", { name: /Black Cat/ });
    await expectTouchTarget(cat);
    await cat.click();
    await expect(cat).toHaveAttribute("aria-pressed", "true");
    const planAction = page.getByRole("button", { name: "Plan my night" });
    await expect(planAction).toBeEnabled();
    await expectTouchTarget(planAction);
    await expect(planAction).toBeInViewport({ ratio: 1 });
    await expectNoHorizontalOverflow(page);
    await saveShot(page, `companion-${theme}-390`);
  });
}

test("native first run with analytics decided hands one useful Plan to the contextual push ask", async ({ page }) => {
  test.setTimeout(90_000);
  await pinLondonEvening(page, 20);
  await page.setViewportSize(VIEWPORT);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await installNativeOnboardingResume(page);
  // This case owns push eligibility. An unanswered analytics choice correctly
  // spends the one-prompt budget and is covered by the consent journeys.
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
    window.localStorage.removeItem("pubmax:nativePush:enabled:v1");
    window.localStorage.removeItem("pubmax:nativePush:dismissedSeq:v1");
    window.localStorage.removeItem("pubmax:nativePush:actionSeq:v1");
    window.sessionStorage.clear();
  });
  await installSuccessfulPlanRoute(page);

  await page.goto("/");
  await expect(page).toHaveURL(/\/onboarding$/);
  await expect(page.getByRole("dialog", { name: NATIVE_PUSH_PROMPT_COPY.title })).toHaveCount(0);

  await answerFirstRunQuestions(page);
  await page.getByRole("button", { name: /Pigeon/ }).click();
  await expect.poll(() => page.evaluate(() => window.localStorage.getItem("pubmax:first-run-companion:v1"))).toBe("pigeon");
  await page.getByRole("button", { name: "Plan my night" }).click();

  await expect(page).toHaveURL(/\/plan\?query=/);
  await expect(page.getByText("Balanced plan", { exact: true })).toHaveCount(0);
  const query = page.getByRole("textbox", { name: "Where, how many, what budget" });
  await expect(query).toHaveValue("Pubs in Soho, maximum £6 per pint");
  await expect(query).toBeEditable();
  expect(await page.evaluate(() => localStorage.getItem("pubmax:nativePush:actionSeq:v1"))).toBeNull();
  await page.getByRole("button", { name: "Plan it", exact: true }).click();
  await expect.poll(() => page.evaluate(
    () => window.localStorage.getItem("pubmax:nativePush:actionSeq:v1"),
  )).toBe("1");
  await expectPushAskOnNextRoute(page);

  // A completed native first run opens Explore on the next launch.
  await relaunchNativeShell(page);
  await expect(page).toHaveURL(/\/map#explore$/);
  await expect(page.getByRole("dialog", { name: NATIVE_PUSH_PROMPT_COPY.title })).toHaveCount(0);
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
  await expect(page.getByRole("heading", { name: "London is ready." })).toHaveCount(0);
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
  await expect(page.getByRole("heading", { name: "London is ready." })).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => ({
    city: window.localStorage.getItem("pubmax:preferredCity:v1"),
    companion: window.localStorage.getItem("pubmax:first-run-companion:v1"),
    tour: window.localStorage.getItem("pubmax-tour-v1-done"),
  }))).toEqual({ city: "london", companion: "badger", tour: "1" });
});

test("Skip releases onboarding budget for the next Plan but never prompts on reboot", async ({ page }) => {
  test.setTimeout(90_000);
  await pinLondonEvening(page, 20);
  await page.setViewportSize(VIEWPORT);
  await installNativeOnboardingResume(page);
  await page.addInitScript((key) => localStorage.setItem(key, "denied"), ANALYTICS_CONSENT_STORAGE_KEY);
  await installSuccessfulPlanRoute(page);

  await page.goto("/");
  await expect(page).toHaveURL(/\/onboarding$/);
  await page.getByRole("button", { name: "Skip" }).click();
  await expect(page).toHaveURL(/\/tonight$/);
  await expect.poll(() => page.evaluate(
    () => window.sessionStorage.getItem("pubmax:prompt-budget:v1"),
  )).toBeNull();

  await page.goto("/map?plan=1");
  const planner = page.getByRole("dialog", { name: "Plan a pub crawl", exact: true });
  await planner.getByRole("combobox", { name: "Area", exact: true }).selectOption({ label: "Clapham" });
  await planner.getByRole("button", { name: "Make a plan" }).click();
  // The plan has to land before Escape: closing the planner mid-generation
  // drops the qualifying action, so no ask is armed for the next route.
  await expect.poll(() => page.evaluate(
    () => window.localStorage.getItem("pubmax:nativePush:actionSeq:v1"),
  )).toBe("1");
  await expectPushAskOnNextRoute(page);

  await relaunchNativeShell(page);
  await expect(page).toHaveURL(/\/map#explore$/);
  await expect(page.getByRole("dialog", { name: NATIVE_PUSH_PROMPT_COPY.title })).toHaveCount(0);
});
