import { expect, test, type Locator, type Page } from "@playwright/test";

const MOBILE_VIEWPORT = { width: 390, height: 844 };

test.beforeEach(async ({ page }) => {
  await page.setViewportSize(MOBILE_VIEWPORT);
  await page.addInitScript(() => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
  });
});

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate(() => ({
          clientWidth: document.documentElement.clientWidth,
          scrollWidth: document.documentElement.scrollWidth,
          bodyScrollWidth: document.body.scrollWidth,
        })),
      { message: "document should not horizontally overflow at 390px" },
    )
    .toEqual({
      clientWidth: MOBILE_VIEWPORT.width,
      scrollWidth: MOBILE_VIEWPORT.width,
      bodyScrollWidth: MOBILE_VIEWPORT.width,
    });
}

async function expectTapTargetsAtLeast44(locator: Locator, label: string): Promise<void> {
  const count = await locator.count();
  for (let i = 0; i < count; i += 1) {
    const control = locator.nth(i);
    if (!(await control.isVisible())) continue;
    const box = await control.boundingBox();
    expect(box, `${label} #${i + 1} should have a layout box`).not.toBeNull();
    if (!box) continue;
    expect(Math.round(box.width), `${label} #${i + 1} width`).toBeGreaterThanOrEqual(44);
    expect(Math.round(box.height), `${label} #${i + 1} height`).toBeGreaterThanOrEqual(44);
  }
}

// Messages needs an account. Signed out, both the inbox and a thread link meet
// the Social sign-in gate, which returns the reader to where they were going.
test.describe("messages mobile surface", () => {
  test("/messages gives a signed-out visitor one way in and one way out at 390px", async ({
    page,
  }) => {
    const response = await page.goto("/messages");
    expect(response?.status()).toBe(200);

    const main = page.getByRole("main");
    await expect(main.getByRole("heading", { name: "Messages", exact: true })).toBeVisible();
    await expect(main.getByText("Sign in to read and send messages.", { exact: true })).toBeVisible();
    await expect(main.getByRole("link", { name: "Sign in", exact: true }))
      .toHaveAttribute("href", "/login?mode=signin&from=%2Fmessages");
    await expect(main.getByRole("link", { name: "Explore", exact: true })).toHaveAttribute("href", "/map");
    await expectTapTargetsAtLeast44(main.locator("a, button"), "messages gate control");
    await expectNoHorizontalOverflow(page);
  });

  test("a signed-out thread link returns to that thread after sign-in", async ({ page }) => {
    const response = await page.goto("/messages/nonexistent");
    expect(response?.status()).toBe(200);

    const main = page.getByRole("main");
    await expect(main.getByRole("heading", { name: "Your mates, their pints", exact: true })).toBeVisible();
    await expect(main.getByRole("link", { name: "Sign in", exact: true }))
      .toHaveAttribute("href", "/login?mode=signin&from=%2Fmessages%2Fnonexistent");
    await expectTapTargetsAtLeast44(main.locator("a, button"), "signed-out thread control");
    await expectNoHorizontalOverflow(page);
  });
});
