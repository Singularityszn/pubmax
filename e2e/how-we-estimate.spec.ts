import { expect, test } from "@playwright/test";

// /how-we-estimate is the plain page every price explanation links to, and
// /signin is the alias every spoken "sign in" lands on. The end-to-end
// regression of 17 Sep 2026 found these two routes with no browser coverage at
// all.

test.describe("/how-we-estimate", () => {

});

test.describe("/signin", () => {
  test("answers a redirect to /login rather than a document of its own", async ({ page }) => {
    // The alias exists so an old link and a spoken "sign in" land on one page
    // (app/signin/page.tsx). A redirect ON THE SERVER is the whole of it: a
    // rendered alias that bounced in the browser would cost a document nobody
    // keeps, which is the cost app/AGENTS.md's /onboarding rule is about.
    //
    // The alias carries no query onward, and nothing in the tree links to it
    // with one: `?from=` rides /login itself (lib/authRedirect.ts holds both
    // paths as sign-in pages a reader may not be returned to). A caller that
    // ever needs the return path through the alias has to make the redirect
    // carry it, and this is the spec that would go red for it.
    const hop = await page.request.get("/signin", { maxRedirects: 0 });
    expect(hop.status()).toBe(307);
    expect(hop.headers().location).toBe("/login");
  });

  test("lands the reader on /login with the door it submits", async ({ page }) => {
    const response = await page.goto("/signin");
    expect(response?.status()).toBe(200);
    await expect(page).toHaveURL(/\/login$/);
    expect(response?.request().redirectedFrom()?.url()).toMatch(/\/signin$/);

    // /login is a FORM SCREEN, so its one painted control is the form's own
    // submit beside the field it submits (components/AGENTS.md).
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    const email = page.locator("input[type='email']").first();
    await expect(email).toBeVisible();
    await expect(page.locator("form").filter({ has: email })).toBeVisible();
  });
});
