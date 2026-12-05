import { expect, test } from "@playwright/test";

// /how-we-estimate is the plain page every price explanation links to, and
// /signin is the alias every spoken "sign in" lands on. The end-to-end
// regression of 17 Sep 2026 found these two routes with no browser coverage at
// all.

const PHONE = { width: 320, height: 844 } as const;
const HOW_WE_ESTIMATE_HREF = "/how-we-estimate";
const PINT_INDEX_LINK = "Explore the Pint Index";

test.describe("/how-we-estimate", () => {
  test("explains prices without labels or hedges", async ({ page }) => {
    const response = await page.goto(HOW_WE_ESTIMATE_HREF);
    expect(response?.status()).toBe(200);

    const main = page.locator("main#main");
    await expect(main).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("How prices work");
    await expect(main).not.toContainText(/est\. £|last sourced|as of|checked \d+ days? ago/i);
  });

  test("keeps the route on to the Pint Index", async ({ page }) => {
    await page.goto(HOW_WE_ESTIMATE_HREF);

    const pintIndex = page.getByRole("link", { name: PINT_INDEX_LINK, exact: true });
    await expect(pintIndex).toHaveAttribute("href", "/pint-index");
    await pintIndex.click();
    await expect(page).toHaveURL(/\/pint-index$/);
  });

  test(`reads on the narrowest phone with no sideways scroll @${PHONE.width}x${PHONE.height}`, async ({
    page,
  }) => {
    await page.setViewportSize(PHONE);
    await page.goto(HOW_WE_ESTIMATE_HREF);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    expect(
      overflow.scrollWidth,
      `the page scrolls sideways: ${overflow.scrollWidth} in ${overflow.clientWidth}`,
    ).toBeLessThanOrEqual(overflow.clientWidth + 1);

    // The way onward is an INLINE link in a sentence, which takes WCAG 2.5.8's
    // inline exception rather than the 44px floor a standalone control owes, so
    // what is measured is that it is on screen, reachable and owns its own
    // centre: a link under the page's own chrome is the method unreachable
    // again.
    const link = page.getByRole("link", { name: PINT_INDEX_LINK, exact: true });
    // The link sits in the last section, so it is brought on screen before its
    // centre is probed: elementFromPoint answers nothing below the fold.
    await link.scrollIntoViewIfNeeded();
    const box = await link.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(PHONE.width);
    const ownsCentre = await page.evaluate(
      ({ x, y }) => Boolean(document.elementFromPoint(x, y)?.closest('a[href="/pint-index"]')),
      { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2 },
    );
    expect(ownsCentre).toBe(true);
    await link.focus();
    await expect(link).toBeFocused();
  });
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
