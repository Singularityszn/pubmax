import { expect, test } from "@playwright/test";

import { expectMapLoadingFrameReleased, expectMobileMapShellReady } from "./helpers/mobileMapShell";

const HATTON = "venue-1vle947";

for (const viewport of [
  { name: "desktop", width: 1280, height: 800 },
  { name: "phone", width: 390, height: 844 },
]) {
  test(`${viewport.name} restored search keeps surrounding pins after the venue closes`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize(viewport);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.route("**/*", (route) => ["GET", "HEAD"].includes(route.request().method())
      ? route.continue()
      : route.abort());
    await page.addInitScript(() => {
      localStorage.setItem("pubmax-tour-v1-done", "1");
      localStorage.setItem("pubmax_onboarding_dismissed", "1");
      sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
    });
    await page.goto(`/map?q=Hatton&sel=${HATTON}`);
    if (viewport.name === "phone") await expectMobileMapShellReady(page);
    await expectMapLoadingFrameReleased(page);
    await expect(page.getByRole("heading", { name: "The Sir Christopher Hatton", exact: true })).toBeVisible({ timeout: 30_000 });

    // The former idle query admitted only Hatton, whose pin sat below the
    // venue drawer. The query still narrows search, but nearby pins stay.
    await expect.poll(async () => Number(await page.locator(".mapCanvasWrap").getAttribute("data-venue-count")))
      .toBeGreaterThan(1);
    await expect(page.getByText("Visiting another city?", { exact: true })).toHaveCount(0);

    const close = page.getByRole("button", { name: "Close pub detail", exact: true });
    await expect(async () => {
      await close.click();
      await expect(page.locator("#main")).not.toHaveClass(/detail-open/, { timeout: 2_000 });
    }).toPass({ timeout: 30_000 });
    await expect(page).toHaveURL(/\/map\?q=Hatton$/);
    await expect.poll(async () => page.evaluate(() => {
      const probe = (window as Window & {
        __pubmaxPaintedMapTapPoints?: () => Array<{ kind: string; id: string }>;
      }).__pubmaxPaintedMapTapPoints;
      return probe?.().some((point) => point.kind === "cluster" ||
        (point.kind === "pin" && !point.id.startsWith("venue-uk-") && point.id !== "venue-1vle947")) ?? false;
    }), { timeout: 30_000, intervals: [1_000] }).toBe(true);

    await page.waitForTimeout(1_000);
    await expect(page.locator("#main")).not.toHaveClass(/detail-open/);
    await expect(page.getByText("Visiting another city?", { exact: true })).toHaveCount(0);
    await page.reload();
    if (viewport.name === "phone") await expectMobileMapShellReady(page);
    await expectMapLoadingFrameReleased(page);
    await expect.poll(async () => Number(await page.locator(".mapCanvasWrap").getAttribute("data-venue-count")))
      .toBeGreaterThan(1);
    await expect.poll(async () => page.evaluate(() => {
      const camera = (window as Window & {
        __pubmaxMapCamera?: { read(): { moving: boolean; settling: boolean } };
      }).__pubmaxMapCamera?.read();
      return Boolean(camera && !camera.moving && !camera.settling);
    })).toBe(true);
    await page.waitForTimeout(1_000);
    await expect(page.locator("#main")).not.toHaveClass(/detail-open/);
    await expect(page.locator("#main")).not.toHaveAttribute("inert");
    await expect.poll(async () => page.evaluate(() => {
      const probe = (window as Window & {
        __pubmaxPaintedMapTapPoints?: () => Array<{ kind: string; id: string }>;
      }).__pubmaxPaintedMapTapPoints;
      return probe?.().some((point) => point.kind === "cluster" ||
        (point.kind === "pin" && !point.id.startsWith("venue-uk-") && point.id !== "venue-1vle947")) ?? false;
    })).toBe(true);
    await expect(page).toHaveURL(/\/map\?q=Hatton$/);
    await expect(page.getByText("Visiting another city?", { exact: true })).toHaveCount(0);
  });
}

for (const selection of ["typed search", "venue suggestion", "base pub suggestion"] as const) {
  test(`a remote ${selection} takes the camera from Near me`, async ({ page, context }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.route("**/*", (route) => ["GET", "HEAD"].includes(route.request().method())
      ? route.continue()
      : route.abort());
    await page.addInitScript(() => {
      localStorage.setItem("pubmax-tour-v1-done", "1");
      localStorage.setItem("pubmax_onboarding_dismissed", "1");
      sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
    });
    // Load the remote matches through a real arrival before comparing them
    // with Near me. Search suggestions alone do not load map venue shards.
    // The base group excludes pubs already shown in the venue index.
    const base = selection === "base pub suggestion";
    const query = base ? "Hammersmith" : "Richmond";
    const target = base ? "The Hammersmith Ram" : "The Prince's Head, Richmond";
    const searchPath = `/map?q=${query}`;
    await page.goto(searchPath);
    await expect.poll(async () => page.evaluate(() => {
      const camera = (window as Window & {
        __pubmaxMapCamera?: { read(): { center: number[]; moving: boolean; settling: boolean } };
      }).__pubmaxMapCamera?.read();
      return camera && !camera.moving && !camera.settling ? camera.center[0] : 0;
    }), { timeout: 30_000 }).toBeLessThan(-0.2);
    await page.getByRole("button", { name: "Clear search", exact: true }).click();
    await page.getByRole("button", { name: /^Map area:/ }).click();
    // The base group searches the current map cells. Chelsea shares a cell
    // with the Ram, even after Near me has finished replacing the old cells.
    const location = base
      ? { latitude: 51.489, longitude: -0.163 }
      : { latitude: 51.5074, longitude: -0.1278 };
    await context.setGeolocation({ ...location, accuracy: 10 });
    // A granted permission can start the banner's read immediately.
    // Supply coordinates first so that read never starts without a position.
    await context.grantPermissions(["geolocation"]);
    const useLocation = page.getByRole("button", { name: "Use my location", exact: true });
    await expect(async () => {
      await useLocation.click();
      await expect(page.getByRole("button", { name: "Map area: Near me. Change city", exact: true }))
        .toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 30_000 });
    await expect.poll(async () => page.evaluate((longitude) => {
      const camera = (window as Window & {
        __pubmaxMapCamera?: { read(): { center: number[]; zoom: number; moving: boolean; settling: boolean } };
      }).__pubmaxMapCamera?.read();
      return Boolean(camera && !camera.moving && !camera.settling &&
        Math.abs(camera.center[0]! - longitude) < 0.001 && camera.zoom >= 13.5);
    }, location.longitude)).toBe(true);

    const search = page.getByRole("combobox", { name: "Search pubs", exact: true });
    await search.fill(query);
    await expect(page.getByRole("listbox", { name: "Search suggestions" })
      .getByRole("option").filter({ hasText: target }))
      .toBeVisible({ timeout: 30_000 });
    let selectedId: string | null = null;
    if (selection === "typed search") {
      await search.press("Escape");
      await page.getByRole("button", { name: "Drink: Pints", exact: true }).focus();
    } else {
      const group = base ? "Pubs on the map" : "Venues";
      const option = page.getByRole("listbox", { name: "Search suggestions" })
        .getByRole("group", { name: group, exact: true })
        .getByRole("option").filter({ hasText: target });
      await expect(option).toBeVisible();
      await option.click();
      await expect(page.getByRole("heading", { name: target, exact: true })).toBeVisible();
      selectedId = new URL(page.url()).searchParams.get("sel");
      expect(selectedId).not.toBeNull();
    }

    // Both areas are west of the reader's location.
    await expect.poll(async () => page.evaluate(() => {
      const camera = (window as Window & {
        __pubmaxMapCamera?: { read(): { center: number[]; zoom: number; moving: boolean; settling: boolean } };
      }).__pubmaxMapCamera?.read();
      return camera && !camera.moving && !camera.settling ? camera.center[0] : 0;
    }), { timeout: 15_000 }).toBeLessThan(-0.2);
    if (selection !== "typed search") {
      await page.getByRole("button", { name: "Close and return to the London map", exact: true }).click();
      await expect(page.locator("#main")).not.toHaveClass(/detail-open/);
    }
    await expect(page).toHaveURL(searchPath);
    if (selection === "typed search") return;
    const response = await page.request.get("/data/venues_slim.json");
    expect(response.ok()).toBe(true);
    const body = await response.json() as { rows: Array<{ id: string; cheapestPrice?: number }> };
    const pricedIds = body.rows.filter((row) => (row.cheapestPrice ?? 0) > 0 && row.id !== selectedId)
      .map((row) => row.id);
    const expectContextualPricePin = async () => {
      // A restored camera can report before the arriving scene has replaced
      // its opening pins. Do not tap a cluster from that earlier scene.
      await expect.poll(() => page.evaluate((ids) => {
        const camera = (window as Window & {
          __pubmaxMapCamera?: { read(): { center: number[]; moving: boolean; settling: boolean } };
        }).__pubmaxMapCamera?.read();
        const probe = (window as Window & {
          __pubmaxPaintedMapTapPoints?: () => Array<{ kind: string; id: string; lng: number }>;
        }).__pubmaxPaintedMapTapPoints;
        return Boolean(camera && !camera.moving && !camera.settling && camera.center[0]! < -0.2 &&
          probe?.().some((point) => point.lng < -0.2 &&
            (point.kind === "cluster" || (point.kind === "pin" && ids.includes(point.id)))));
      }, pricedIds), { timeout: 30_000 }).toBe(true);
      const cluster = await page.evaluate((ids) => {
        const probe = (window as Window & {
          __pubmaxPaintedMapTapPoints?: () => Array<{ kind: string; id: string; lng: number; x: number; y: number }>;
        }).__pubmaxPaintedMapTapPoints;
        const points = probe?.() ?? [];
        if (points.some((point) => point.kind === "pin" && point.lng < -0.2 && ids.includes(point.id))) return null;
        return points.find((point) => point.kind === "cluster" && point.lng < -0.2) ?? null;
      }, pricedIds);
      if (cluster) await page.mouse.click(cluster.x, cluster.y);
      await expect.poll(() => page.evaluate((ids) => {
        const probe = (window as Window & {
          __pubmaxPaintedMapTapPoints?: () => Array<{ kind: string; id: string; lng: number }>;
        }).__pubmaxPaintedMapTapPoints;
        return probe?.().some((point) => point.kind === "pin" && point.lng < -0.2 && ids.includes(point.id)) ?? false;
      }, pricedIds)).toBe(true);
    };
    await expectContextualPricePin();
    await page.reload();
    await expect.poll(async () => page.evaluate(() => {
      const camera = (window as Window & {
        __pubmaxMapCamera?: { read(): { center: number[]; moving: boolean; settling: boolean } };
      }).__pubmaxMapCamera?.read();
      return camera && !camera.moving && !camera.settling ? camera.center[0] : 0;
    }), { timeout: 30_000 }).toBeLessThan(-0.2);
    await expect(page).toHaveURL(searchPath);
    await expect(page.locator("#main")).not.toHaveClass(/detail-open/);
    await expectContextualPricePin();
  });
}
