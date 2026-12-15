import { expect, test, type Page } from "@playwright/test";

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  return errors;
}

async function prepareReturningVisitor(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.localStorage.setItem("pubmaxx:analytics-consent:v1", "denied");
  });
}

test.describe("near desk mode", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("switches Pint to Desk and serves an honest Soho answer", async ({ page }) => {
    const errors = watchErrors(page);
    await prepareReturningVisitor(page);
    const response = await page.goto("/near?patch=soho");
    expect(response?.status()).toBe(200);

    const modeSwitch = page.getByRole("radiogroup", { name: "What to find" });
    await expect(modeSwitch).toBeVisible();
    const pintOption = page.getByRole("radio", { name: "Pints" });
    const deskOption = page.getByRole("radio", { name: "Work spots" });
    await expect(pintOption).toHaveAttribute("aria-checked", "true");
    await expect(page.locator("section.nmn")).toBeVisible();
    await expect(page.locator(".nmnCard").first()).toBeVisible();

    const pack = page.waitForResponse(response => new URL(response.url()).pathname === "/data/london_desks/desks.json");
    await deskOption.click();
    await expect(deskOption).toHaveAttribute("aria-checked", "true");
    await expect(page).toHaveURL(/mode=desk/);
    await expect(page.getByRole("heading", { name: /Somewhere to sit around Soho/ })).toBeVisible();
    await expect(page.locator(".ndnHero .ndnHeroName")).toBeVisible();
    await expect(page.locator(".ndnHero .ndnFacts li").first()).toBeVisible();
    await expect(
      page
        .getByText(/^(Open until |Open all day|Opens |Closed today|Hours unknown)/)
        .first(),
    ).toBeVisible();
    await expect(page.getByText("Laptops: not known")).toHaveCount(0);
    await expect(page.getByText("No seat data yet")).toHaveCount(0);
    const { observedAt } = await (await pack).json();
    const date = new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeZone: "UTC" }).format(new Date(observedAt));
    await expect(page.locator(".ndnSource")).toContainText(`Data dated ${date}.`);
    await expect(
      page.getByRole("link", { name: "OpenStreetMap contributors" }),
    ).toBeVisible();
    // The mode answers in the switch's own words: "Desk" was the code's name
    // for it, not a word a reader could act on (UX sprint, 16 Oct 2026).
    await expect(page.locator(".ndnSource")).toContainText("Work spot data from");
    await expect(page.getByRole("list", { name: "More work spots nearby" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Find a work spot nearby" })).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("deep-links desk mode and names a thin locality honestly", async ({ page }) => {
    const errors = watchErrors(page);
    await prepareReturningVisitor(page);
    await page.route("**/data/london_desks/desks.json", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          version: 1,
          source: "osm",
          observedAt: "2026-08-16T04:01:27.583Z",
          venues: [],
        }),
      });
    });
    const response = await page.goto("/near?mode=desk&patch=soho");
    expect(response?.status()).toBe(200);
    await expect(page.getByRole("radio", { name: "Work spots" })).toHaveAttribute("aria-checked", "true");
    await expect(page.getByRole("heading", {
      name: "No work spots listed within 2.5 km of Soho. Try another area or work spot type.",
      exact: true,
    })).toBeVisible();
    await expect(page.getByRole("group", { name: "Work spot type" })).toBeVisible();
    await expect(page.locator(".ndnHero")).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test("a shared patch link opens in Pint even when Desk is remembered", async ({ page }) => {
    const errors = watchErrors(page);
    await prepareReturningVisitor(page);
    // Someone who used Desk once: the remembered mode must not rewrite a link
    // that names its own content.
    await page.addInitScript(() => {
      window.localStorage.setItem("pubmax:near-mode:v1", "desk");
    });
    await page.goto("/near?patch=soho");
    await expect(page.getByRole("radio", { name: "Pints" })).toHaveAttribute("aria-checked", "true");
    await expect(page.locator("section.nmn")).toBeVisible();
    await expect(page).not.toHaveURL(/mode=desk/);

    // The bare page still honours the choice.
    await page.goto("/near");
    await expect(page.getByRole("radio", { name: "Work spots" })).toHaveAttribute("aria-checked", "true");
    expect(errors).toEqual([]);
  });
});
