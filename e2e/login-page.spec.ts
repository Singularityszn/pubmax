import { expect, test } from "./helpers/routeTeardown";

import { installAuthDoubles } from "./helpers/authDoubles";

test.use({ serviceWorkers: "block", reducedMotion: "reduce" });

for (const phone of [true, false]) {
  test.describe(phone ? "phone sign-in navigation" : "desktop sign-in navigation", () => {
    test.use({ viewport: { width: phone ? 390 : 1440, height: 1000 }, hasTouch: phone, isMobile: phone });

    test("reaches the full sign-in page with the return destination", async ({ page }) => {
      await installAuthDoubles(page);
      await page.goto("/about");
      if (phone) {
        await page.getByRole("link", { name: "Sign in", exact: true }).click();
        // An in-app move to /login opens the sign-in sheet over the page.
        const sheet = page.getByRole("dialog", { name: "Sign in or join", exact: true });
        await expect(sheet).toBeVisible();
        await expect(page).toHaveURL(/\/login\?from=%2Fabout$/);
        await sheet.getByRole("link", { name: "More ways to sign in", exact: true }).click();
      } else {
        const trigger = page.getByRole("button", { name: "Sign in", exact: true });
        await expect(async () => {
          await trigger.click();
          await expect(page.getByRole("link", { name: "Open full sign-in page" })).toBeVisible({ timeout: 1_000 });
        }).toPass();
        await expect(trigger).toHaveAttribute("aria-expanded", "true");
        await expect(page).toHaveURL(/\/about$/);
        await page.keyboard.press("Escape");
        await expect(trigger).toBeFocused();
        await trigger.click();
        await page.getByRole("link", { name: "Open full sign-in page" }).click();
      }
      await expect(page).toHaveURL(/\/login\?from=%2Fabout$/);
      await expect(page.getByRole("heading", { name: "Sign in or create your account", exact: true })).toBeVisible();
    });
  });
}

test("email requests preserve the selected door and its distinct destination", async ({ page, baseURL }) => {
  await page.route("https://pubmaxxing.com/**", async (route) => {
    const url = new URL(route.request().url());
    const response = await route.fetch({ url: `${baseURL}${url.pathname}${url.search}` });
    await route.fulfill({ response });
  });
  await installAuthDoubles(page);
  await page.goto("https://pubmaxxing.com/login?from=%2Fmap");
  await expect(page.getByRole("button", { name: "Sign in with handle and password", exact: true })).toBeEnabled();
  const requests: { redirect: string | null; email: string }[] = [];
  await page.route("https://pubmaxx-e2e.supabase.co/auth/v1/otp**", async (route) => {
    const request = route.request();
    const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
    if (request.method() === "OPTIONS") {
      await route.fulfill({ status: 204, headers });
      return;
    }
    requests.push({ redirect: new URL(request.url()).searchParams.get("redirect_to"), email: request.postDataJSON().email });
    await route.fulfill({ status: 200, headers, contentType: "application/json", body: "{}" });
  });
  for (const intent of ["signin", "signup"] as const) {
    await page.getByRole("tab", { name: intent === "signin" ? "Sign in" : "New here", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`mode=${intent}`));
    await page.locator('main input[type="email"]').fill("person@example.test");
    await page.getByRole("button", {
      name: intent === "signin" ? "Email me a sign-in link" : "Email me a sign-up link", exact: true,
    }).click();
    await expect(page.getByRole("button", { name: "Link sent", exact: true })).toBeVisible();
    const sent = requests.at(-1)!;
    expect(sent.email).toBe("person@example.test");
    expect(new URL(sent.redirect!).searchParams.get("next")).toBe(intent === "signin" ? "/map" : "/u/you");
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem("pubmax:arrival-intent:v1")!).intent)).toBe(intent);
  }
  expect(requests).toHaveLength(2);
});
