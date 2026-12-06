import { expect, test } from "@playwright/test";
import { ACCOUNTS, AUTH_STORAGE_KEY, readDeviceAccounts, readDeviceIdentity } from "./helpers/authDoubles";
import { ROBIN, FOX, fixture, capture, ready, shot, observeDisposal, evidence, portrait, canvas } from "./helpers/originalMeshAcceptance";

test.use({ storageState: { cookies: [], origins: [] }, serviceWorkers: "block", colorScheme: "light", reducedMotion: "no-preference" });
test.beforeEach(async ({ page }) => { test.setTimeout(90_000); await page.clock.install(); });

test.describe("O1", () => {
  test.use({ viewport: { width: 1440, height: 900 } });
  test("O1: the mounted account switch retires A before B's independent Pal resolves", async ({ page }, info) => {
    const fx = await fixture(page, info.project.use.baseURL!, true); const seen = capture(page);
    await evidence(page, info, seen, fx, async () => {
      await page.goto("/pal"); await ready(page, seen); await shot(page, info, "owner-a");
      const old = await observeDisposal(page); fx.holdB();
      await page.getByRole("button", { name: /Account options/ }).first().click();
      await expect(page.locator(".authAccountMenu")).toBeVisible();
      await page.getByRole("button", { name: "Switch account", exact: true }).click();
      const row = page.locator(".authSwitcherList .authSwitcherRow").filter({ hasText: "@" + ACCOUNTS.B.handle });
      await expect(row).toHaveCount(1);
      const switchOrdinal = seen.events.length;
      await row.click();
      await expect.poll(() => fx.ownerReads.includes(ACCOUNTS.B.id)).toBe(true);
      await expect(page.getByRole("img", { name: /Robin in 3D/ })).toHaveCount(0);
      await expect.poll(() => old.evaluate(node => node.isConnected)).toBe(false);
      await expect.poll(() => old.evaluate(node => (node as HTMLCanvasElement & { acceptanceContextLost?: boolean }).acceptanceContextLost)).toBe(true);
      await expect(portrait(page).locator("canvas")).toHaveCount(0);
      fx.releaseB(); await ready(page, seen, FOX);
      await expect.poll(async () => (await readDeviceIdentity(page)).handle).toBe(ACCOUNTS.B.handle);
      const session = await page.evaluate(key => JSON.parse(localStorage.getItem(key) ?? "null") as { user?: { id?: string } } | null, AUTH_STORAGE_KEY);
      expect(session?.user?.id).toBe(ACCOUNTS.B.id);
      expect((await readDeviceAccounts(page)).some(x => x.userId === ACCOUNTS.B.id)).toBe(true);
      await expect(page.getByRole("heading", { name: FOX.name, exact: true })).toBeVisible();
      const storedPal = await page.evaluate(() => JSON.parse(localStorage.getItem("pubmax_pub_pal_v1") ?? "null") as { id?: string; ownerId?: string; name?: string; appearance?: { species?: string } } | null);
      expect(storedPal).toMatchObject({ id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", ownerId: ACCOUNTS.B.id, name: "Fox", appearance: { species: "fox" } });
      expect(fx.ownerReads).toContain(ACCOUNTS.B.id);
      await expect(page.getByRole("img", { name: /Robin in 3D/ })).toHaveCount(0);
      // The mounted account menu is still open after switching. Dismiss it
      // through the product's supported Escape action before judging pixels.
      await page.keyboard.press("Escape");
      await expect(page.locator(".authAccountMenu")).toBeHidden();
      await canvas(page).scrollIntoViewIfNeeded();
      await expect.poll(() => canvas(page).evaluate(node => {
        const box = node.getBoundingClientRect();
        const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
        return hit === node;
      }), { message: "The current fox canvas is unobscured at its centre" }).toBe(true);
      await shot(page, info, "owner-b"); await old.dispose();
      seen.ownerRetirements.push({ from: ROBIN, to: FOX, switchOrdinal });
    });
  });
});
