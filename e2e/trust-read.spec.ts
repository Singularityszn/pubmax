import { drinkLensEmptyVenueNote, drinkLensUnknownRowLabel } from "@/lib/mapExperienceLens";
import { expect, test, type Page } from "@playwright/test";

import {
  COMMUNITY_SHEET_FIXTURE_VENUE_ID,
  COMMUNITY_SHEET_FIXTURE_VENUE_NAME,
} from "./helpers/communitySheetFixture";


// THE TRUST STORY READS ONE WAY, on the community-sheet fixture pub (captain's cut,
// 5 Sept 2026, Fable51Fix section 1).
//
// Production (e8dfd8d, 5 Sept) holds one public Pint Drop at the fixture pub: Lager £4.50 by handle `tester`, no authority key, no
// confirmation. That row is the fixture, served here by a route mock in the
// shape /api/pint-drops answers, so the test needs no durable store and no
// clock the server holds.
//
// Two states are driven through the SAME page and the SAME sheet, and for
// each the fence is the regression that may never return: "No price yet" and
// "No beer price logged here yet" while a visible public drop exists, or a
// hedge beside the figure. The chip is what is asserted, never the confirm
// action, because the action lands in a sibling PR (second-drinker-write) and
// the two must merge in either order: `[data-pint-trust]` is the element that action mounts against.

const VENUE_ID = COMMUNITY_SHEET_FIXTURE_VENUE_ID;
const DAY_MS = 24 * 60 * 60 * 1000;
const ABSENCES = [
  "No price yet",
  drinkLensEmptyVenueNote("beer", "ready"),
  drinkLensEmptyVenueNote("regular beer", "ready"),
  drinkLensUnknownRowLabel("beer", "ready"),
  "needs a second drinker",
  "needs a fresh drinker",
];

type DropRow = {
  id: string;
  venueId: string;
  handle: string;
  drink: string;
  priceGbp: number;
  passedDownNote: string;
  era: string;
  provenance: "contributor";
  status: "visible";
  visibility: "public";
  createdAt: string;
  pintPhotoUrl: null;
  venuePhotoUrl: null;
  venueName: string;
  venueMapUrl: string;
  authorityKey?: string;
  confirmation?: {
    confirmationId: string;
    confirmedAt: string;
    basis: "second_reporter";
    confirmingDropId: string;
  } | null;
};

function row(overrides: Partial<DropRow> = {}): DropRow {
  return {
    id: "e3f592df-0dc3-434e-a6a4-a154e5358bbc",
    venueId: VENUE_ID,
    handle: "tester",
    drink: "Lager",
    priceGbp: 4.5,
    passedDownNote: "",
    era: "",
    provenance: "contributor",
    status: "visible",
    visibility: "public",
    createdAt: new Date(Date.now() - 4 * DAY_MS).toISOString(),
    pintPhotoUrl: null,
    venuePhotoUrl: null,
    venueName: COMMUNITY_SHEET_FIXTURE_VENUE_NAME,
    venueMapUrl: `/map?sel=${VENUE_ID}`,
    ...overrides,
  };
}

const FIXTURES = {
  "logged-once": () => [row()],
  confirmed: () => {
    const confirmation = {
      confirmationId: "conf-1",
      confirmedAt: new Date(Date.now() - DAY_MS).toISOString(),
      basis: "second_reporter" as const,
      confirmingDropId: "drop-2",
    };
    return [
      row({ confirmation, createdAt: new Date(Date.now() - 2 * DAY_MS).toISOString() }),
      row({
        id: "drop-2",
        handle: "second_drinker",
        authorityKey: "account-second",
        confirmation,
        createdAt: new Date(Date.now() - 3 * DAY_MS).toISOString(),
      }),
    ];
  },
} as const;

type TrustState = keyof typeof FIXTURES;

async function serveDrops(page: Page, drops: DropRow[]): Promise<void> {
  await page.route("**/api/pint-drops**", async (route) => {
    const url = new URL(route.request().url());
    const venueId = url.searchParams.get("venueId");
    const body = venueId && venueId !== VENUE_ID ? [] : drops;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ drops: body }),
    });
  });
}

async function dismissFirstRunChrome(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.localStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.localStorage.setItem("pubmaxx:analytics-consent:v1", "denied");
  });
}

// The Overview's own chip. The hero price at the top of the same sheet repeats
// the price with its trust state, so it is left out here and read on its own below.
const chip = (page: Page, state: TrustState) =>
  page.locator(
    `.venueInspector [data-pint-trust="${state}"][data-venue-id="${VENUE_ID}"]:not(.venueActionCard *):not([data-venue-hero-price] *)`,
  );

const actionCardChip = (page: Page, state: TrustState) =>
  page.locator(
    `.venueInspector [data-venue-hero-price] [data-pint-trust="${state}"][data-venue-id="${VENUE_ID}"]`,
  );

for (const viewport of [
  { name: "phone", width: 390, height: 844 },
  { name: "desktop", width: 1440, height: 900 },
]) {
  test.describe(`${viewport.name} ${viewport.width}x${viewport.height}`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test.beforeEach(async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await dismissFirstRunChrome(page);
    });

    for (const state of Object.keys(FIXTURES) as TrustState[]) {
      test(`${state}: the chip carries the state and the sheet words no absence`, async ({
        page,
      }) => {
        test.setTimeout(120_000);
        await serveDrops(page, FIXTURES[state]());

        const response = await page.goto(`/map?sel=${VENUE_ID}`);
        expect(response?.status()).toBe(200);

        const sheet = page.locator(".venueInspector").first();
        await expect(sheet).toBeVisible({ timeout: 60_000 });
        if (viewport.name === "phone") await sheet.getByText("Price details", { exact: true }).click();
        await expect(chip(page, state)).toBeVisible({ timeout: 30_000 });
        await expect(chip(page, state)).toContainText("£4.50");

        // The regression fence. Read the whole sheet, not one row, so a
        // second block wording an absence above or below the chip fails too.
        const text = await sheet.innerText();
        for (const absence of ABSENCES) {
          expect(text.toLowerCase(), absence).not.toContain(absence.toLowerCase());
        }

        // The price at the top of the sheet: the peek on a phone, the action card on a desktop.
        // Neighbouring pubs' sheets stay mounted out of view, so read the selected one.
        const hero = viewport.name === "phone"
          ? page.getByRole("dialog", { name: COMMUNITY_SHEET_FIXTURE_VENUE_NAME, exact: true }).locator("[data-venue-hero-price]")
          : page.locator(".venueInspector [data-venue-hero-price]");
        if (state === "confirmed") {
          // A confirmed price leads, and the top of the sheet carries the same state.
          const top = viewport.name === "phone" ? hero.locator(`[data-pint-trust="${state}"]`) : actionCardChip(page, state);
          await expect(top).toBeVisible({ timeout: 15_000 });
          await expect(top).toContainText("£4.50");
        } else {
          // One unconfirmed report stands below the pub's estimate and never takes its place (#5375).
          await expect(hero).toContainText(/£\d+\.\d{2}/, { timeout: 15_000 });
          await expect(hero).not.toContainText("£4.50");
          await expect(hero.locator(`[data-pint-trust="${state}"]`)).toHaveCount(0);
          await expect(chip(page, state)).toContainText("A drinker logged £4.50.");
        }
        await expect(hero).not.toContainText("No price yet");
      });
    }
  });
}
