import { mkdirSync } from "node:fs";
import { resolve } from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { installAuthDoubles } from "./helpers/authDoubles";
import { attachBill } from "./helpers/priceBill";
import { openVenueSecondaryActions } from "./helpers/venueActions";

/**
 * The contribution gate asks two questions: a sign-in and a handle. It asks no
 * age question, so the only door a signed-in drinker can meet on the price path
 * is the handle door.
 *
 * The keyless e2e server verifies no bearer, so the write is answered by a
 * route mock in the shape the gate answers. What is proved here is the browser
 * half: the door that opens, the words on it, and where it sits.
 */
test.use({
  launchOptions: { args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] },
  viewport: { width: 390, height: 844 },
});

const UNPRICED = "venue-1k89h7u";
const SHOT_DIR = resolve(
  process.cwd(),
  "artifacts/proof/contribution-handle-door",
  process.env.PW_PROOF_LANE ?? "after",
);
const SHOOTING = process.env.PW_PROOF_SHOTS === "1";
const SHOT_SIZES = [
  { name: "390", width: 390, height: 844 },
  { name: "768", width: 768, height: 1024 },
  { name: "1440", width: 1440, height: 900 },
] as const;

type GateAnswer = { status: string; error: string; code: string };

/** The gate's answer to the write. */
async function serveGate(page: Page, state: { answer: GateAnswer }) {
  await page.route("**/api/pint-drops**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ drops: [] }),
    }),
  );
  await page.route("**/api/price-submit**", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    return route.fulfill({
      status: 409,
      contentType: "application/json",
      body: JSON.stringify(state.answer),
    });
  });
}

/**
 * The venue surface, whichever frame this width owns: the phone's shared sheet
 * under 641, the desktop drawer above it. Both render the same inspector, and
 * the sheet mounts only inside the phone shell, so a shot at another width has
 * to be driven from its own navigation rather than by resizing this one.
 */
async function openVenueSurface(page: Page) {
  const inspector = page.locator(".venueInspector");
  const expand = page.getByRole("button", { name: "Expand sheet" });
  await expect
    .poll(async () => (await inspector.isVisible()) || (await expand.isVisible()), {
      timeout: 60_000,
    })
    .toBe(true);
  if (!(await inspector.isVisible()) && (await expand.isVisible())) await expand.click();
  await expect(inspector).toBeVisible();
  return inspector;
}

async function typeAndLog(page: Page): Promise<void> {
  const sheet = await openVenueSurface(page);
  const phone = (page.viewportSize()?.width ?? 0) <= 640;
  const submit = sheet.locator(".venuePriceSubmit");
  // A phone keeps the pub's log door under More in the action card.
  if (!phone) await expect(sheet.locator('[data-price-door="log"]')).toBeVisible({ timeout: 30_000 });
  await expect(async () => {
    const door = phone
      ? (await openVenueSecondaryActions(page.locator('.mobileSheetPortal[data-sheet-kind="venue"]'))).getByRole("button", { name: /^Log a price at / })
      : sheet.locator('[data-price-door="log"]');
    await door.click();
    await expect(submit).toBeVisible({ timeout: 1_500 });
  }).toPass({ timeout: 20_000 });
  await sheet.getByRole("textbox", { name: /Price of a beer at/ }).fill("4.40");
  await expect(async () => {
    await attachBill(sheet);
    await sheet.getByRole("button", { name: "Log it" }).click();
    await expect(page.locator(".contributionGate")).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 25_000 });
}

/**
 * One shot per width, each from its own navigation. Nothing is resized under a
 * live dialog: the phone sheet unmounts above 640, and a resized shot would be
 * a picture of a surface this width never draws.
 */
async function shoot(
  page: Page,
  state: { answer: GateAnswer },
  name: string,
): Promise<void> {
  if (!SHOOTING) return;
  mkdirSync(SHOT_DIR, { recursive: true });
  for (const size of SHOT_SIZES) {
    await page.setViewportSize({ width: size.width, height: size.height });
    await page.goto(`/map?sel=${UNPRICED}`);
    await typeAndLog(page);
    await expect(page.locator(".contributionGate")).toBeVisible();
    await page.screenshot({ path: `${SHOT_DIR}/${name}-${size.name}.png` });
  }
}

test.setTimeout(180_000);

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.localStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.localStorage.setItem("pubmaxx:analytics-consent:v1", "denied");
  });
});

test("the door is the viewport's at every width, never the drawer's", async ({
  page,
}) => {
  // The dialog is opened from inside the desktop map drawer, a transformed and
  // filtered box, which was the containing block for its fixed backdrop: the
  // panel sat above the viewport with only "Not now" reachable.
  const state = {
    answer: {
      status: "onboarding_required",
      error: "Choose a public handle before contributing.",
      code: "ONBOARDING_REQUIRED",
    } as GateAnswer,
  };
  const stub = await installAuthDoubles(page);
  await serveGate(page, state);
  await page.goto("/");
  await stub.signedInAs("A");

  for (const size of SHOT_SIZES) {
    await page.setViewportSize({ width: size.width, height: size.height });
    await page.goto(`/map?sel=${UNPRICED}`);
    await typeAndLog(page);
    const panel = page.locator(".contributionGate");
    await expect(panel).toBeVisible();
    const box = await panel.boundingBox();
    expect(box, `${size.name}: the panel has a box`).not.toBeNull();
    expect(box!.y, `${size.name}: the panel starts inside the viewport`).toBeGreaterThanOrEqual(0);
    expect(
      box!.y + box!.height,
      `${size.name}: the panel ends inside the viewport`,
    ).toBeLessThanOrEqual(size.height + 1);
    await expect(
      page.locator(".contributionGate").getByRole("link", { name: "Choose a handle" }),
    ).toBeInViewport();
  }
});

test("the handle door asks for a handle alone", async ({ page }) => {
  const state = {
    answer: {
      status: "onboarding_required",
      error: "Choose a public handle before contributing.",
      code: "ONBOARDING_REQUIRED",
    } as GateAnswer,
  };
  const stub = await installAuthDoubles(page);
  await serveGate(page, state);
  await page.goto("/");
  await stub.signedInAs("A");
  await page.goto(`/map?sel=${UNPRICED}`);
  await typeAndLog(page);

  const gate = page.locator(".contributionGate");
  await expect(gate).not.toContainText(/date of birth|18 or over/i);
  await expect(gate.getByRole("link", { name: "Choose a handle" })).toBeVisible();
  // A door that ASKS prints no alarm line: the gate's own refusal sentence is
  // what the heading and the button already say.
  await expect(gate.locator(".contributionGateError")).toHaveCount(0);

  await shoot(page, state, "handle-door");
});
