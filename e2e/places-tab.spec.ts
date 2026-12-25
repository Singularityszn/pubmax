import { expect, test, type Page } from "@playwright/test";

// The city picker at /places: pick a city, set it, and prove the surfaces that
// read the stored city open on it. The proof is the RENDERED app rather than
// the store, because the preference is only useful in so far as Map and Near
// actually follow it.
//
// Product owner, Oct 2026 UX audit: Places is a setting, not a tab. The primary
// row is Map, Tonight, Plan, You; the picker is reached from the map's city
// chip ("Search a UK town") and the footer's "Pick your city", and its list
// keeps London as the first planning door, with one city-request line.

const PREFERRED_CITY_KEY = "pubmax:preferredCity:v1";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.localStorage.setItem("pubmaxx:analytics-consent:v1", "denied");
    // Nothing clears the preferred city here on purpose. addInitScript runs on
    // EVERY navigation, so a clear would wipe the city the test had just set
    // the moment it navigated to check that Map followed it. Each test gets a
    // fresh browser context, so the store starts empty anyway.
  });
});

async function storedCity(page: Page): Promise<string | null> {
  return page.evaluate(
    (key) => window.localStorage.getItem(key),
    PREFERRED_CITY_KEY,
  );
}

async function chooseManchester(page: Page) {
  // Manchester has no listed prices, so it is not a row on the list; its
  // panel still answers at its own address.
  await page.goto("/places?city=manchester");
  await expect(
    page.getByRole("heading", { level: 1, name: "Manchester", exact: true }),
  ).toBeVisible();
  await page.getByTestId("places-set-city").click();
  await expect(page.getByText("This is your city.", { exact: true })).toBeVisible();
  expect(await storedCity(page)).toBe("manchester");
  // Setting it swaps the painted action for the way onward, and there is still
  // exactly one of them.
  await expect(page.locator("[data-primary-action]")).toHaveCount(1);
  await expect(page.getByTestId("places-set-city")).toHaveCount(0);
}

for (const width of [768, 1440]) {
  test(`desktop Map opens the selected Manchester city at ${width}px`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width, height: 900 });
    await chooseManchester(page);

    const map = page
      .getByRole("navigation", { name: "Site navigation" })
      .getByRole("link", { name: "Explore", exact: true });
    await expect(map).toHaveAttribute("href", "/map/manchester");
    const otherTab = await page.context().newPage();
    await otherTab.goto("/places?city=london");
    await otherTab.getByTestId("places-set-city").click();
    await expect(map).toHaveAttribute("href", "/map");
    await otherTab.goto("/places?city=manchester");
    await otherTab.getByTestId("places-set-city").click();
    await expect(map).toHaveAttribute("href", "/map/manchester");
    await otherTab.close();
    await map.click();
    await expect(page).toHaveURL(/\/map\/manchester$/);
    await expect(page.locator(".citySwitcherTrigger").first()).toHaveAttribute(
      "aria-label",
      /Map area: Manchester/,
    );

    await page.goto("/map");
    await expect(page).toHaveURL(/\/map$/);
    await expect(page.locator(".citySwitcherTrigger").first()).toHaveAttribute(
      "aria-label",
      /Map area: London/,
    );
  });
}
