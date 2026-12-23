import { expect, test, type Page } from "@playwright/test";

import { stubSocialAuthProviders } from "./helpers/authDoubles";
import { installDeterministicMapBasemap } from "./helpers/mapNetworkFixtures";
import { mobileMapShellControl, mobileVenueSheet } from "./helpers/mobileMapShell";
import { expectPubPageListsDrink } from "./helpers/pubPageDrink";

const BRAND = "Guinness";
const BRAND_SLUG = "guinness";
const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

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
  await installDeterministicMapBasemap(page);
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

  const answer = page.locator(".drinkBrandDirectory__from");
  await expect(answer.locator("strong")).toHaveText(/^£\d+\.\d{2}$/);
  const cheapest = await answer.locator("strong").innerText();
  // The answer, the description and the first row name one pub at one price.
  const firstVenue = page.locator(".drinkBrandDirectory__venue").first();
  const cheapestPub = await firstVenue.innerText();
  await expect(answer).toContainText(`The cheapest listed ${BRAND} pint in London is ${cheapest} at ${cheapestPub}`);
  await expect(page.locator(".drinkBrandDirectory__fromPublisher")).toHaveCount(0);

  const summary = page.locator(".drinkBrandDirectory__summary");
  await expect(summary).toHaveText(
    /^[1-9]\d* pubs with listed Guinness pints\. The median is £\d+\.\d{2} using the lowest listing per pub\. Prices recorded (on \d{1,2} \w+ \d{4}|from \d{1,2} \w+ \d{4} to \d{1,2} \w+ \d{4})\.$/,
  );
  const total = Number((await summary.innerText()).split(" ")[0]);
  expect(total).toBeGreaterThan(20);
  await expect(page.locator(".drinkBrandDirectory__sectionCount")).toHaveText(
    `Showing 20 of ${total} pubs`,
  );
  await expect(page.locator('meta[name="description"]')).toHaveAttribute(
    "content",
    new RegExp(`^${literal(`The cheapest listed ${BRAND} pint in London is ${cheapest} at ${cheapestPub}`)}.*\\. ${total} London pubs list a ${BRAND} pint\\.$`),
  );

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
  const prices = (await rows.allInnerTexts()).map((text) => Number(text.match(/£(\d+\.\d{2})/)?.[1]));
  expect(prices.every(Number.isFinite), "every ranked price should be numeric").toBe(true);
  expect(prices).toEqual([...prices].sort((left, right) => left - right));
  expect(prices[0]).toBe(Number(cheapest.slice(1)));
  await expect(page.locator(".drinkBrandDirectory__publisher")).toHaveCount(0);
  await expect(page.locator(".drinkBrandDirectory__venue")).toHaveCount(20);

  for (let index = 0; index < 20; index += 1) {
    const row = rows.nth(index);
    await expect(row.locator(".drinkBrandDirectory__venue")).toHaveCount(1);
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
    const errors = watchBrowserErrors(page);
    await setLandingState(page);
    await assertLandingContract(page);

    // The pub's own page lists this drink at the price that this page quotes (#5563).
    const first = page.locator(".drinkBrandDirectory__row").first();
    const quoted = await page.locator(".drinkBrandDirectory__from strong").innerText();
    const pubPath = await first.locator(".drinkBrandDirectory__venue").getAttribute("href");
    await expectPubPageListsDrink(page, pubPath!, BRAND, quoted);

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
    const price = mobileVenueSheet(page)
      .getByTestId("spill-price-step")
      .getByRole("textbox", { name: "What did it cost?" });
    await expect(price).toBeInViewport();
    await expect(price).toBeEditable();
    await expect(page).toHaveURL((url) =>
      url.pathname === "/map" &&
      url.searchParams.get("sel") === namedVenueId &&
      url.searchParams.get("brand") === BRAND_SLUG &&
      !url.searchParams.has("log"),
    );
    await expect(page.locator(".logIntentFallback")).toHaveCount(0);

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
