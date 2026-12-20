import { expect, test, type Page } from "@playwright/test";
import { addSessionHint, installAuthDoubles } from "./helpers/authDoubles";

test.use({ viewport: { width: 390, height: 844 } });

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.localStorage.setItem("pubmaxx:analytics-consent:v1", "denied");
  });
});

function primaryNav(page: Page) {
  return page.getByRole("navigation", { name: "Primary" });
}

test("/out answers a permanent redirect to /tonight, query kept", async ({ request }) => {
  const plain = await request.get("/out", { maxRedirects: 0 });
  expect(plain.status()).toBe(308);
  expect(new URL(plain.headers().location ?? "", "http://x").pathname).toBe("/tonight");

  const weekend = await request.get("/out?day=weekend", { maxRedirects: 0 });
  expect(weekend.status()).toBe(308);
  const target = new URL(weekend.headers().location ?? "", "http://x");
  expect(target.pathname).toBe("/tonight");
  expect(target.search).toBe("?day=weekend");
});

test("an old /out link lands on Tonight, and no Out door is left", async ({ page, baseURL }) => {
  await installAuthDoubles(page);
  await page.goto("/nearby");
  await page.evaluate(() => localStorage.setItem("__e2e_signed_in_account", "A"));
  await addSessionHint(page, baseURL!);
  await page.goto("/out");
  await expect(page).toHaveURL(/\/tonight$/);
  await expect(page.getByTestId("tonight-screen")).toBeVisible();

  const nav = primaryNav(page);
  await expect(nav.getByRole("link", { name: "Out", exact: true })).toHaveCount(0);
  await expect(nav.getByRole("link", { name: "Vibes", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );
  expect(
    await nav
      .locator(".mobileTab")
      .evaluateAll((links) => links.map((link) => link.getAttribute("aria-label"))),
  ).toEqual(["Explore", "Vibes", "Social"]);
});
