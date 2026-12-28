import { expect } from "@playwright/test";
import { test } from "./helpers/ownClientIp";
import { installDeterministicMapBasemap } from "./helpers/mapNetworkFixtures";
import { comparisonDrinkKey, type PubComparisonRequest, type PubComparisonResponse } from "../lib/pubComparison";

const drink = { category: "beer" as const, drinkLabel: "Guinness", serving: "pint" };
const choices = [
  { id: "venue-test-a", name: "The Crown", area: "Islington", address: "1 Test Street" },
  { id: "venue-test-b", name: "The Crown", area: "Camden", address: "2 Test Street" },
];
// A fresh /plan document can hold a second, closed copy of the panel for a moment: React keeps the
// streamed planner in a hidden buffer until it reveals or drops it. Only the open panel is the live one.
const OPEN_COMPARISON = "#compare-pubs[open]";

for (const width of [390, 1440]) {
  test(`a map drink opens Plan with its pub and serving at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await installDeterministicMapBasemap(page);
    await page.addInitScript(() => {
      localStorage.setItem("pubmax-tour-v1-done", "1");
      localStorage.setItem("pubmax_onboarding_dismissed", "1");
      sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
    });
    // This pub lists both a half and a pint of Start Bay Bitter.
    await page.goto("/map?sel=venue-uk-n309669289&at=50.2681%2C-3.6523");
    await expect(page.locator(".unverifiedPubHead[aria-busy=false]")).toBeVisible();
    const expand = page.getByRole("button", { name: "Expand sheet", exact: true });
    if (await expand.isVisible()) await expand.click();
    await page.getByRole("button", { name: "Drinks menu" }).click();
    const pint = page.locator("#base-pub-drinks .drinkRow")
      .filter({ has: page.getByText("Start Bay Bitter", { exact: true }) })
      .filter({ has: page.getByText("Pint", { exact: true }) });
    await pint.getByRole("link", { name: "Compare nearby pubs" }).click();

    await expect(page).toHaveURL(/\/plan#compare-pubs$/);
    const comparison = page.locator(OPEN_COMPARISON);
    await expect(comparison).toContainText("Start Bay Inn");
    await expect(comparison.getByRole("list", { name: "Your order" })).toContainText(/1 × Start Bay Bitter, pint/i);
  });

  test(`comparison keeps exact servings, branches and private choices at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.route("**/api/venue-search?*", (route) => route.fulfill({ json: { status: "ready", venues: choices } }));
    await page.route("**/api/pub-comparison*", async (route) => {
      if (route.request().method() === "GET") {
        const ids = new URL(route.request().url()).searchParams.get("venues")?.split(",") ?? [];
        await route.fulfill({ json: { status: "ready", venues: choices.filter((pub) => ids.includes(pub.id)).map((pub) => ({ ...pub, borough: pub.area })),
          drinks: ids.length ? [{ ...drink, key: comparisonDrinkKey(drink) }] : [], coverage: "ready", meetingPoints: [{ id: "big-ben", name: "Big Ben" }] } });
        return;
      }
      const input = route.request().postDataJSON() as PubComparisonRequest;
      const output: PubComparisonResponse = { status: "ready", completeVenueCount: 1, meetingPoint: { id: "big-ben", name: "Big Ben" },
        venues: choices.map((pub, index) => ({
          id: pub.id, name: pub.name, address: pub.address, borough: pub.area, knownSubtotalPence: index ? 0 : 1000,
          totalPence: index ? null : 1000, mapHref: `/map?sel=${pub.id}`,
          walk: { status: "unavailable", minutes: null, method: null, timing: null },
          items: input.order.map((requested) => ({ requested, status: index ? "missing" : "matched", reason: index ? "Serving size is not recorded." : null,
            lineTotalPence: index ? null : 1000, evidence: index ? null : { ...drink, pricePence: 500, serving: "pint", sourceClass: "listed",
              sourceKind: "directory", sourceUrl: "https://example.org/test-menu", publisher: "Test pub", date: "2026-10-01", dateMeaning: "source-read", eligible: true } })),
        })) };
      await route.fulfill({ json: output });
    });
    await page.goto("/tools");
    await expect(page.locator(OPEN_COMPARISON)).toBeVisible();
    await expect(page.locator("#compare-pubs")).toHaveCount(1);
    for (const pub of choices) {
      // The field is painted on the server, so a fill before hydration is lost.
      // Retry the action, as e2e/AGENTS.md describes.
      await expect(async () => {
        await page.getByLabel("Pub name", { exact: true }).fill("Crown");
        await page.getByRole("button", { name: `Add ${pub.name}, ${pub.area}`, exact: true }).click({ timeout: 1_000 });
      }).toPass({ timeout: 20_000 });
    }
    await page.getByLabel("Drink and serving", { exact: true }).selectOption(comparisonDrinkKey(drink));
    await page.getByLabel("Number in your order", { exact: true }).fill("2");
    await page.getByRole("button", { name: "Add to order", exact: true }).click();
    await page.getByLabel("Public meeting point, optional").selectOption("big-ben");
    await page.getByRole("button", { name: "Compare these pubs", exact: true }).click();
    const results = page.getByRole("region", { name: "Your order, pub by pub" });
    const branch = (address: string) => results.getByRole("listitem").filter({
      has: page.getByRole("heading", { name: `The Crown, ${address}`, exact: true }),
    });
    const first = branch("1 Test Street");
    const second = branch("2 Test Street");
    await expect(first.getByText("Order total £10.00", { exact: true })).toBeVisible();
    await expect(first.getByText("2 × Guinness, pint: £10.00", { exact: true })).toBeVisible();
    await expect(second.getByText("No complete total for this order. Order incomplete.", { exact: true })).toBeVisible();
    await expect(second.getByText("Serving size is not recorded.", { exact: true })).toBeVisible();
    await expect(second).not.toContainText("£");
    await expect(results.getByText(/No saving can be compared between pubs/)).toBeVisible();
    await expect(results).not.toContainText("Compared with");
    const shared = page.getByRole("textbox", { name: "Pub links to share" });
    await expect(shared).toHaveValue(/venue-test-a[\s\S]*venue-test-b/);
    await expect(shared).not.toHaveValue(/Big Ben|Guinness|£/);
    await expect(page.getByRole("link", { name: "Open this pub to plan: The Crown, 1 Test Street", exact: true })).toHaveAttribute("href", "/map?sel=venue-test-a");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.getByRole("button", { name: "Remove Guinness, pint", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Your order, pub by pub", exact: true })).toHaveCount(0);
    await expect(page).toHaveURL(/\/plan#compare-pubs$/);
  });
}
