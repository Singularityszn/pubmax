import { expect, test, type Page } from "@playwright/test";
// A real short Soho walk reproduced with the saved-plan map link.

// The Dolphin Tavern and The Enterprise stand 17 m apart. Princess Louise is 415 m away.
const HOLBORN_STOP_IDS = ["venue-12ino21", "venue-1xu6lap", "venue-4xlgb0"];
type RouteDisc = { id: string; x: number; y: number };
// A crawl disc has a 16 px radius and a 2.5 px stroke outside it.
const CRAWL_DISC_WIDTH = 37;

async function openHolbornCrawl(page: Page) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => {
    localStorage.setItem("pubmax-theme", "light");
    localStorage.setItem("pubmax-tour-v1-done", "1");
    localStorage.setItem("pubmax-tour-v2-done", "1");
    localStorage.setItem("pubmax_onboarding_dismissed", "1");
    sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
    localStorage.setItem("pubmax:map-first-visit-arrival:v1", "dismissed");
    localStorage.setItem("pubmaxx:analytics-consent:v1", "denied");
  });
  await page.goto(`/map?mode=build&pubs=${HOLBORN_STOP_IDS.join(",")}`);
  await expect(page.locator(".mapCanvasWrap[data-route-stops]")).toHaveAttribute("data-route-stops", "3", { timeout: 60_000 });
  const discs = () => page.evaluate(() => {
    const win = window as typeof window & {
      __pubmaxMapCamera?: { read(): { moving: boolean; settling: boolean } };
      __pubmaxPaintedRouteTapPoints?: () => RouteDisc[];
    };
    const camera = win.__pubmaxMapCamera?.read();
    if (!camera || camera.moving || camera.settling) return null;
    return win.__pubmaxPaintedRouteTapPoints?.() ?? null;
  });
  let fitted: RouteDisc[] = [];
  await expect.poll(async () => { fitted = (await discs()) ?? []; return fitted.map((disc) => disc.id).sort(); }, { timeout: 30_000 })
    .toEqual(["venue-12ino21", "venue-4xlgb0"]);
  return { discs, fitted };
}

function overlapping(painted: RouteDisc[]) {
  return painted.flatMap((left, index) => painted.slice(index + 1)
    .filter((right) => Math.hypot(left.x - right.x, left.y - right.y) < CRAWL_DISC_WIDTH)
    .map((right) => `${left.id}+${right.id}`));
}

test("close stops share one disc at the fitted zoom, and it opens the first stop", async ({ page }) => {
  const { fitted } = await openHolbornCrawl(page);
  expect(overlapping(fitted)).toEqual([]);
  const shared = fitted.find((disc) => disc.id === "venue-12ino21")!;
  await page.mouse.click(shared.x, shared.y);
  await expect(page).toHaveURL(/sel=venue-12ino21/);
});
