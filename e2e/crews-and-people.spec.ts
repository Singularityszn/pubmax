import { expect, test } from "@playwright/test";

import { answerClaimedHandleReads } from "./helpers/authDoubles";

// The gate, from the browser's side.
//
// Signed-out Social shows one sign-in door and hides crew and directory data.

const PHONE = { width: 390, height: 844 };
const SIGNED_OUT_TITLE = "Your mates, their pints";

test.describe("Signed-out Social", () => {
  test("offers no crew surface anywhere on the page", async ({ page }) => {
    await page.goto("/social");
    await expect(
      page.getByRole("heading", { level: 1, name: SIGNED_OUT_TITLE, exact: true }),
    ).toBeVisible();
    await expect(page.getByRole("main").getByRole("link", { name: "Sign in" })).toHaveAttribute(
      "href",
      /^\/login\?.*from=%2Fsocial/,
    );

    await expect(page.getByRole("heading", { name: "Your crews" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Start a crew" })).toHaveCount(0);
    await expect(page.locator('a[href^="/social/crews/"]')).toHaveCount(0);
    await expect(page.locator(".crews")).toHaveCount(0);
  });

  test("signed-out Social does not request or render a directory empty state", async ({
    page,
  }) => {
    let directoryReads = 0;
    page.on("request", (request) => {
      if (new URL(request.url()).pathname === "/api/profiles/directory") {
        directoryReads += 1;
      }
    });
    await page.goto("/social");
    await expect(
      page.getByRole("heading", { level: 1, name: SIGNED_OUT_TITLE, exact: true }),
    ).toBeVisible();
    await expect(page.getByRole("heading", { name: "People on PUBMAXX" })).toHaveCount(0);
    await expect(page.locator(".peopleDir")).toHaveCount(0);
    await expect(page.getByText("You already follow everyone here.")).toHaveCount(0);
    await expect(
      page.getByText("Nobody has claimed a handle yet."),
    ).toHaveCount(0);
    expect(directoryReads).toBe(0);
  });

  test("the directory refuses a signed-out reader and lists nobody", async ({ request }) => {
    const response = await request.get("/api/profiles/directory?limit=5");
    expect(response.status()).toBe(401);
    const raw = await response.text();
    expect(raw).not.toContain("@example.com");
    expect(raw).not.toMatch(/"people"/);
  });

  test("a crew page never leaks a crew to a reader Social has not verified", async ({
    page,
  }) => {
    await page.goto("/social/crews/50000000-0000-4000-8000-000000000001");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    // Either "not open to you" or the load failure. Never a member view.
    await expect(page.getByRole("heading", { name: "Who is in" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Leave this crew/ })).toHaveCount(0);
  });
});

test.describe("A profile statistic is a way in", () => {
  test.use({ viewport: PHONE });
  test.beforeEach(async ({ page }) => {
    await answerClaimedHandleReads(page, (handle) => handle === "pubmaxx" ? { id: "00000000-0000-4000-8000-0000000000aa", handle, name: "PUBMAXX" } : null);
  });

  test("every tile links to a surface that exists", async ({ page }) => {
    await page.goto("/u/pubmaxx");
    const stats = page.locator(".profileStats");
    await expect(stats).toBeVisible();

    await expect(async () => {
      const current = await stats.evaluate((node) => ({
        tiles: node.querySelectorAll('[role="listitem"]').length,
        links: [...node.querySelectorAll<HTMLAnchorElement>("a.profileStatLink")].map((anchor) => ({
          href: anchor.getAttribute("href"),
          targetExists: !anchor.hash || Boolean(document.getElementById(anchor.hash.slice(1))),
        })),
      }));
      expect(current.tiles).toBe(6);
      expect(current.links.length).toBeGreaterThanOrEqual(2);
      for (const link of current.links) {
        expect(link.href, "every linked tile carries a destination").toMatch(/^\/u\/pubmaxx(#|\/people\/)/);
        expect(link.targetExists, `${link.href} opens a real section`).toBe(true);
      }
    }).toPass();
  });

});
