import { expect, test } from "@playwright/test";
import { installAuthDoubles, seedSignedIn } from "./helpers/authDoubles";

test.use({ launchOptions: { args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] } });
test.setTimeout(90_000);

function listing(index: number, pubMatched = false) {
  return {
    id: `count-fixture-${index}`,
    sourceId: `count-fixture-${index}`,
    kind: "quiz",
    title: `Count fixture ${index}`,
    placeName: `Count fixture venue ${index}`,
    ...(index === 0 || pubMatched ? { venueId: "venue-4xlgb0" } : {}),
    startsAt: new Date(Date.now() + 3_600_000).toISOString(),
    observedAt: new Date(Date.now() - 60_000).toISOString(),
    source: { label: "Count fixture", url: `https://example.com/listing/${index}` },
    confidence: "listed",
  };
}

test("Tonight's later listings distinguish listings shown from their accepted venue links", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route("**/api/out?**", (route) => route.fulfill({
    json: {
      status: "ready", listingsStatus: "ready", events: [listing(0), listing(1)],
      venueMatch: "ready", attribution: [], openPlans: [], openPlansStatus: "ready",
      observedAt: {}, providers: [],
    },
  }));
  // Tonight needs a claimed account.
  await installAuthDoubles(page);
  await seedSignedIn(page, "A");
  // /out folded into /tonight: the listings live behind its Tomorrow switch.
  await page.goto("/tonight");
  const later = page.getByTestId("tonight-later");
  await later.getByRole("button", { name: "Tomorrow", exact: true }).click();
  await expect(later.getByTestId("out-listing-count")).toHaveText(
    "2 listings shown. 1 linked to a venue on our map.",
  );
  await expect(later.getByTestId("out-listing-row")).toHaveCount(2);
  await expect(later.getByRole("link", { name: "Open on map", exact: true })).toHaveCount(1);
});

test("Tonight's later listings make no match-count claim when venue matching is unavailable", async ({ page }) => {
  await page.route("**/api/out?**", (route) => route.fulfill({
    json: {
      status: "degraded", listingsStatus: "ready", events: [listing(1)],
      venueMatch: "unavailable", attribution: [], openPlans: [], openPlansStatus: "ready",
      observedAt: {}, providers: [],
    },
  }));
  await installAuthDoubles(page);
  await seedSignedIn(page, "A");
  await page.goto("/tonight");
  const later = page.getByTestId("tonight-later");
  await later.getByRole("button", { name: "Tomorrow", exact: true }).click();
  await expect(later.getByTestId("out-listing-count")).toHaveText("1 listing shown.");
  await expect(later.getByTestId("out-venue-match-notice")).toBeVisible();
  await expect(later.getByTestId("out-listing-row")).toHaveCount(1);
});
