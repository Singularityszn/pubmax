import { expect, test } from "@playwright/test";

// The gate, from the browser's side.
//
// Signed-out Social shows one sign-in door and hides crew and directory data.

test.describe("Signed-out Social", () => {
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
