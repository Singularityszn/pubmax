import { expect, test, type Locator, type Page } from "@playwright/test";

import { ACCOUNTS, installAuthDoubles, seedSignedIn } from "./helpers/authDoubles";
import { expectStreamedPageSettled } from "./helpers/streamedPage";

async function openOwnProfile(page: Page): Promise<void> {
  await installAuthDoubles(page);
  await page.route((url) => url.pathname === `/api/profiles/${ACCOUNTS.A.handle}`, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        profile: {
          id: ACCOUNTS.A.id,
          handle: ACCOUNTS.A.handle,
          displayName: ACCOUNTS.A.name,
          bio: "A local looking for a good pint.",
          createdAt: "2026-08-01T12:00:00.000Z",
          updatedAt: "2026-08-01T12:00:00.000Z",
        },
        socialLinks: [],
        counts: { followers: 0, following: 0 },
        viewerFollowing: false,
        followsViewer: false,
      }),
    }),
  );
  await seedSignedIn(page, "A");
  await page.goto(`/u/${ACCOUNTS.A.handle}`);
  await expectStreamedPageSettled(page);
  await expect(page.locator(".profileIdentity")).toBeVisible();
}

async function openAccountMenu(page: Page): Promise<Locator> {
  const menu = page.locator(".authAccountMenu");
  await expect(async () => {
    if (!(await menu.isVisible())) {
      await page.getByRole("button", { name: /Account options/ }).click();
    }
    await expect(menu).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 20_000 });
  return menu;
}

for (const viewport of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
  test(`profile account menu signs out at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await openOwnProfile(page);
    const menu = await openAccountMenu(page);
    await menu.getByRole("button", { name: "Sign out", exact: true }).click();
    await expect(menu).toBeHidden();
    await expect(page.getByRole("button", { name: /Account options/ })).toHaveCount(0);
    const signIn = page.getByRole("link", { name: "Sign in", exact: true })
      .or(page.getByRole("button", { name: "Sign in", exact: true }));
    await expect(signIn.first()).toBeVisible();
  });

  test(`the account edit link opens on the same profile at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await openOwnProfile(page);
    await expect(page.getByRole("button", { name: "Edit profile", exact: true })).toBeVisible();
    for (let request = 0; request < 2; request += 1) {
      const menu = await openAccountMenu(page);
      await menu.getByRole("link", { name: "Edit profile", exact: true }).click();
      const editor = page.locator("#profile-editing");
      await expect(editor).toBeVisible();
      await expect(editor.getByRole("button", { name: "Cancel", exact: true })).toBeVisible();
      await expect.poll(() => new URL(page.url()).searchParams.has("edit")).toBe(false);
      await editor.getByRole("button", { name: "Cancel", exact: true }).click();
      await expect(editor).toBeHidden();
      await page.goBack();
      await expect(page.getByRole("button", { name: "Edit profile", exact: true })).toBeVisible();
      await expect(editor).toBeHidden();
      expect(new URL(page.url()).searchParams.has("edit")).toBe(false);
    }
  });
}
