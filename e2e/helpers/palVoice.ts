import { expect, type Page } from "@playwright/test";
import { DEFAULT_PAL_DRAFT } from "../../lib/pubPal";
import { ACCOUNTS, installAuthDoubles, seedSignedIn } from "./authDoubles";

export async function openPalVoice(page: Page) {
  const nav = page.getByRole("navigation", { name: /^(Site navigation|Search and account)$/ });
  const account = nav.getByRole("button", { name: `Account options for ${ACCOUNTS.A.name}`, exact: true });
  const profile = nav.getByRole("link", { name: "You", exact: true })
    .and(page.locator(`a[href="/u/${ACCOUNTS.A.handle}"]`));
  await expect(account.or(profile)).toBeVisible();
  const pal = nav.getByRole("link", { name: /^Pub Pal(?:,.*)?$/ });
  await pal.click();

  // The quick sheet and the full page both use /pal. Only the full page offers voice.
  const sheet = page.getByRole("dialog", { name: "Pub Pal", exact: true });
  await sheet.getByRole("link", { name: "Your Pal's look and memory", exact: true }).click();
  await expect(page).toHaveURL(/\/pal$/);
  const start = page.getByRole("button", { name: "Start voice chat", exact: true });
  await expect(start).toBeVisible();
  return start;
}

/** Wide maps have a chip that starts the call in place. Only a dropped tap is tapped again. */
export async function startCallFromMapChip(page: Page): Promise<void> {
  const chip = page.getByRole("button", { name: "Talk to Ripley, your Pub Pal", exact: true });
  await expect(async () => {
    if (await chip.isVisible()) await chip.click({ timeout: 2_000 });
    await expect(page.locator(".palVoiceBar").getByRole("status")).toHaveText(/Ripley is (listening|talking)/, { timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
}

export async function openPalForVoiceTest(
  page: Page,
  { memoryProposals, hidden, mapOnly }: { memoryProposals: boolean; hidden: boolean; mapOnly: boolean },
) {
  const timestamp = "2026-10-04T12:00:00.000Z";
  let pal = {
    id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", ownerId: ACCOUNTS.A.id,
    name: "Ripley",
    appearance: DEFAULT_PAL_DRAFT.appearance, personality: DEFAULT_PAL_DRAFT.personality,
    voice: DEFAULT_PAL_DRAFT.voice, muted: false, hidden,
    proposalPreferences: { memories: memoryProposals, routes: true }, masteryPoints: 0,
    createdAt: timestamp, updatedAt: timestamp,
  };
  await page.route("**/api/pub-pal", (route) => {
    if (route.request().method() === "DELETE") return route.fulfill({ json: { ok: true } });
    if (route.request().method() === "PATCH") pal = { ...pal, ...route.request().postDataJSON() };
    return route.fulfill({ json: { pal } });
  });
  await page.route("**/api/pub-pal/memories", (route) => route.fulfill({ json: { memories: [] } }));
  await page.route("**/api/pub-pal/tool-turn", (route) => route.fulfill({ status: 204 }));
  await installAuthDoubles(page);
  await page.addInitScript(() => {
    localStorage.setItem("pubmax-tour-v1-done", "1");
    localStorage.setItem("pubmax:first-run-welcome:v1", "1");
    localStorage.setItem("pubmaxx:analytics-consent:v1", "denied");
    localStorage.setItem("pubmax:identityNudge:dismissedAt:v1", String(Date.now()));
    localStorage.setItem("pubmaxx.pub-pal-route-activation.v1", JSON.stringify({
      version: 1, activatedAt: new Date().toISOString(),
    }));
  });
  if (mapOnly) {
    // Any page of the app can hold the account. This one draws no map.
    await page.goto("/robots.txt");
    await page.evaluate((savedPal) => {
      localStorage.setItem("__e2e_signed_in_account", "A");
      localStorage.setItem("pubmax_pub_pal_v1", JSON.stringify(savedPal));
    }, pal);
  } else {
    await seedSignedIn(page, "A");
  }
  const identityReady = page.waitForResponse((response) =>
    new URL(response.url()).pathname === "/api/identity/handle/current" && response.status() === 200,
  );
  // The Pal page itself: e2e/pal-voice-lifecycle.spec.ts walks the door from the top bar.
  await page.goto(mapOnly ? "/map" : "/pal");
  await identityReady;
  if (mapOnly) await page.evaluate((savedPal) => localStorage.setItem("pubmax_pub_pal_v1", JSON.stringify(savedPal)), pal);
}

/** The app's own answer with four pubs, which the stand-in provider then delivers. */
export async function askForFourPubs(page: Page, query: string) {
  // Asked from the page, so it spends this test's own rate budget (helpers/ownClientIp.ts).
  const { status, answer } = await page.evaluate(async (query) => {
    const response = await fetch("/api/pub-pal/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ query }) });
    return { status: response.status, answer: await response.json() };
  }, query);
  expect(status).toBe(200);
  expect(answer.cards).toHaveLength(4);
  return answer;
}

