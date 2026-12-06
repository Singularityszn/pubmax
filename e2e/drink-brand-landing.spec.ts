import { expect, test, type Page } from "@playwright/test";

import { stubSocialAuthProviders } from "./helpers/authDoubles";
import { mobileMapShellControl } from "./helpers/mobileMapShell";

const BRAND = "Guinness";
const BRAND_SLUG = "guinness";
const SUMMARY = "345 pubs with listed Guinness pints.";

function watchBrowserErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`console: ${message.text()}`);
  });
  return errors;
}

async function setLandingState(page: Page): Promise<void> {
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  // Keep auth and analytics browser calls inside the deterministic keyless test
  // boundary. The product still mounts its real providers, but this proof does
  // not depend on a network-only Supabase project or Vercel runtime endpoint.
  await page.route("https://pubmaxx-e2e.supabase.co/**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: "{}",
    }),
  );
  await stubSocialAuthProviders(page);
  await page.routeWebSocket("wss://pubmaxx-e2e.supabase.co/realtime/v1/websocket**", () => {});
  await page.addInitScript(() => {
    if (!localStorage.getItem("pubmax-theme")) localStorage.setItem("pubmax-theme", "light");
    localStorage.setItem("pubmax-tour-v1-done", "1");
    localStorage.setItem("pubmax_onboarding_dismissed", "1");
    sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
    localStorage.setItem("pubmax:map-first-visit-arrival:v1", "dismissed");
    localStorage.setItem("pubmaxx:analytics-consent:v1", "denied");
    localStorage.setItem("pubmax:e2e-defer-shell:v1", "now");
  });
}

async function assertLandingContract(page: Page): Promise<void> {
  const response = await page.goto(`/drink/${BRAND_SLUG}`, { waitUntil: "domcontentloaded" });
  expect(response?.status()).toBe(200);
  await expect(
    page.getByRole("heading", { level: 1, name: `Cheapest ${BRAND} pints in London`, exact: true }),
  ).toBeVisible();

  await expect(page.locator(".drinkBrandDirectory__from strong")).toHaveText("From £3.09");
  await expect(page.locator(".drinkBrandDirectory__fromPublisher")).toHaveCount(0);

  const summary = page.locator(".drinkBrandDirectory__summary");
  await expect(summary).toHaveText(SUMMARY);

  const actions = page.locator(".screenActions");
  const primaryAction = actions.getByRole("link", { name: "Open the map", exact: true });
  const secondaryAction = actions.getByRole("link", {
    name: `Log a ${BRAND} pint price`,
    exact: true,
  });
  // ?brand= alone. decodeDrinkLens already fills the category from the brand,
  // and PubMap excludes beer from the selected lens, so ?drink=beer would not
  // select a lens. `log=1` names the venue it arms.
  await expect(primaryAction).toHaveAttribute("href", "/map?brand=guinness");
  await expect(secondaryAction).toHaveAttribute(
    "href",
    /^\/map\?sel=[^&]+&brand=guinness&log=1$/,
  );

  const areaNav = page.getByRole("navigation", { name: `${BRAND} in other areas` });
  await expect(areaNav).toBeVisible();
  const areaLinks = areaNav.getByRole("link");
  expect(await areaLinks.count()).toBeGreaterThan(0);
  await expect(areaLinks.first()).toHaveAttribute("href", /\/area\/[^/]+\/drink\/guinness$/);
  // Area pages publish on the floor alone again, so Victoria's pair is back.
  await expect(areaNav.getByRole("link", { name: "Victoria", exact: true }))
    .toHaveAttribute("href", "/area/victoria/drink/guinness");

  const rows = page.locator(".drinkBrandDirectory__row");
  await expect(rows).toHaveCount(20);
  await expect(rows.first().locator(".drinkBrandDirectory__venue")).toHaveText("J.J. Moon's");
  await expect(rows.first()).toContainText("£3.09");
  // One publisher block per price: the hero states the "From" figure's, and
  // every row states its own beside its own figure, rank 1 included
  // (docs/VOICE.md).
  await expect(page.locator(".drinkBrandDirectory__fromPublisher")).toHaveCount(0);
  await expect(page.locator(".drinkBrandDirectory__publisher")).toHaveCount(0);
  await expect(rows.first().locator(".drinkBrandDirectory__publisher")).toHaveCount(0);
  await expect(page.locator(".drinkBrandDirectory__venue")).toHaveCount(20);

  for (let index = 0; index < 20; index += 1) {
    const row = rows.nth(index);
    await expect(row.locator(".drinkBrandDirectory__venue")).toHaveCount(1);
    await expect(row.locator(".drinkBrandDirectory__publisher")).toHaveCount(0);
  }
}

test.describe("Guinness landing cross-surface journey", () => {
  test.use({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 1,
    hasTouch: true,
    isMobile: true,
  });

  test("keeps brand Map state, restores Back, and arms the explicit log picker", async ({ page }) => {
    test.setTimeout(120_000);
    const errors = watchBrowserErrors(page);
    await setLandingState(page);
    await assertLandingContract(page);

    await page.getByRole("link", { name: "Open the map", exact: true }).click();
    await expect(page).toHaveURL(/\/map\?brand=guinness$/);
    await (await mobileMapShellControl(page, "filters", 45_000)).click();
    const filtersSheet = page.locator('.mobileSheetPortal[data-sheet-kind="filters"]:visible');
    await expect(filtersSheet).toBeVisible();
    await expect(
      filtersSheet.locator('select[aria-label="Favourite pint or beer brand"]'),
    ).toHaveValue(BRAND_SLUG);
    await filtersSheet.locator(".surfaceNavHome").click();
    await expect(filtersSheet).toHaveCount(0);

    await page.goBack();
    await expect(page).toHaveURL(/\/drink\/guinness$/);
    await expect(
      page.getByRole("heading", { level: 1, name: `Cheapest ${BRAND} pints in London`, exact: true }),
    ).toBeVisible();

    const logLink = page.getByRole("link", {
      name: `Log a ${BRAND} pint price`,
      exact: true,
    });
    const logHref = await logLink.getAttribute("href");
    const namedVenueId = new URL(logHref ?? "", page.url()).searchParams.get("sel");
    // The page names a pub only when the map's eager shard carries it, so this
    // arrival RESOLVES: the pub's own sheet opens with the composer armed.
    expect(namedVenueId).not.toBeNull();

    await logLink.click();
    // The landing href order is sel, brand, log. The map rewrites its own
    // address on arrival (it may add drink=beer as the rest lane). Hold the
    // three owned params, never the landing's query order.
    await expect
      .poll(() => {
        const url = new URL(page.url());
        if (url.pathname !== "/map") return "";
        return [
          url.searchParams.get("sel"),
          url.searchParams.get("brand"),
          url.searchParams.get("log"),
        ].join("|");
      })
      .toBe(`${namedVenueId}|guinness|1`);
    const venueSheet = page.locator('.mobileSheetPortal[data-sheet-kind="venue"]');
    await expect(venueSheet.locator(".mobileSharedSheet")).toHaveClass(/open/, {
      timeout: 45_000,
    });
    await expect(page.locator("form.dropComposer")).toBeVisible({ timeout: 45_000 });
    await expect(page.locator(".logIntentFallback")).toHaveCount(0);
    expect(new URL(page.url()).searchParams.get("sel")).toBe(namedVenueId);

    expect(errors, "journey should not emit page or console errors").toEqual([]);
  });
});

test("unsupported drink brands return a 404", async ({ page }) => {
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    // Chromium reports the expected document 404 as a resource error. Keep
    // every other console error visible to this contract.
    if (message.text() !== "Failed to load resource: the server responded with a status of 404 (Not Found)") {
      consoleErrors.push(message.text());
    }
  });
  const response = await page.goto("/drink/not-real", { waitUntil: "domcontentloaded" });
  expect(response?.status()).toBe(404);
  expect(pageErrors, "404 should not emit runtime page errors").toEqual([]);
  expect(consoleErrors, "404 should not emit unexpected console errors").toEqual([]);
});
