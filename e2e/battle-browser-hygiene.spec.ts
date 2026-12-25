import { expect, test } from "@playwright/test";
import { signInForPlanner } from "./helpers/authDoubles";

for (const width of [1280, 390]) {
  test(`analytics denial survives the Home, map and Tonight journey at ${width}px`, async ({ page }, info) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width, height: 844 });
    await page.addInitScript(() => {
      localStorage.setItem("pubmax-tour-v1-done", "1");
      localStorage.setItem("pubmax_onboarding_dismissed", "1");
      sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
      if (!sessionStorage.getItem("battle-consent-prepared")) {
        localStorage.removeItem("pubmaxx:analytics-consent:v1");
        sessionStorage.setItem("battle-consent-prepared", "1");
      }
    });
    await page.goto("/privacy", { waitUntil: "domcontentloaded" });
    const analyticsSwitch = page.getByRole("switch", { name: "Usage analytics", exact: true });
    await expect(analyticsSwitch).toHaveAttribute("aria-checked", "true");
    await analyticsSwitch.click();
    await expect(analyticsSwitch).toHaveAttribute("aria-checked", "false");
    // The live walk's own routes (F19, 30 Oct): a pub selected on the map, a
    // pub ledger, Tonight and Pal.
    const ledgerId = await page.evaluate(async () => {
      const response = await fetch("/sitemap.xml");
      return /\/pubs\/(venue-[a-z0-9-]+)/.exec(await response.text())?.[1] ?? null;
    });
    expect(ledgerId).not.toBeNull();
    for (const path of ["/map?log=1", `/map?sel=${ledgerId}`, `/ledger/${ledgerId}`, "/tonight", "/pal", "/"]) {
      await page.goto(path, { waitUntil: "domcontentloaded" });
      await expect.poll(() => page.evaluate(() => localStorage.getItem("pubmaxx:analytics-consent:v1"))).toBe("denied");
    }
    await page.reload();
    await expect.poll(() => page.evaluate(() => localStorage.getItem("pubmaxx:analytics-consent:v1"))).toBe("denied");
    await page.screenshot({ path: info.outputPath("consent-denied-after-navigation.png"), fullPage: true });
  });

  test(`a failed import preserves the private list for a retry at ${width}px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 844 });
    await signInForPlanner(page);
    const submitted: unknown[] = [];
    await page.route("**/api/pub-list-import", async (route) => {
      if (route.request().method() === "GET") {
        await route.fulfill({ json: { drafts: [] } });
        return;
      }
      const body: { text?: string } = route.request().postDataJSON();
      submitted.push(body);
      const items = [
        { rawLine: "The Harp, Soho", name: "The Harp", areaHint: "Soho", state: "matched",
          venue: { id: "harp", name: "The Harp", area: "Soho", layer: "curated" } },
        { rawLine: "The Crown, Soho", name: "The Crown", areaHint: "Soho", state: "matched",
          venue: { id: "crown", name: "The Crown", area: "Soho", layer: "curated" } },
      ];
      await route.fulfill(submitted.length === 1
        ? { status: 503, json: { error: "Matching is unavailable. Try again." } }
        : { json: { importId: "retry-fixture", source: null, truncated: false,
          items: body.text?.includes("\n") ? items : items.slice(0, 1) } });
    });
    await page.goto("/plan");
    const door = page.getByRole("button", { name: "Import pub list", exact: true });
    const dialog = page.getByRole("dialog", { name: "Import a pub list" });
    await page.locator("details.planMore > summary").click();
    await expect(async () => {
      await door.click();
      await expect(dialog.getByLabel("Paste your pub list")).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: 20_000 });
    const text = dialog.getByLabel("Paste your pub list");
    await text.fill("The Harp, Soho");
    const match = dialog.getByRole("button", { name: "Match these pubs" });
    await match.click();
    await expect(dialog.getByRole("status")).toHaveText("Matching is unavailable. Try again.");
    await expect(text).toHaveValue("The Harp, Soho");
    await expect(match).toBeEnabled();
    await match.click();
    await expect(dialog.getByText("1 line to review.", { exact: false })).toBeVisible();
    await expect(text).toHaveCount(0);
    expect(submitted).toEqual([{ text: "The Harp, Soho" }, { text: "The Harp, Soho" }]);
    await dialog.getByRole("button", { name: "Import another list", exact: true }).click();
    await text.fill("The Harp, Soho\nThe Crown, Soho");
    await match.click();
    await expect(dialog.getByText("2 lines to review.", { exact: false })).toBeVisible();
    await expect(text).toHaveCount(0);
    expect(submitted).toEqual([
      { text: "The Harp, Soho" }, { text: "The Harp, Soho" },
      { text: "The Harp, Soho\nThe Crown, Soho" },
    ]);
    await page.screenshot({ path: info.outputPath("import-retry.png"), fullPage: true });
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(door).toBeFocused();
  });
}
