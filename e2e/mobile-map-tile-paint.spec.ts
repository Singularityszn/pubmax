import { expect, test, type Browser, type Page } from "@playwright/test";
import sharp from "sharp";

/** A cold phone map paints its tiles and its first pin inside this on a throttled profile. */
const PAINT_SLA_MS = 16_000;
/** perf/AGENTS.md: a slow verdict is unanimous, so one slow runner moment is not a slow map. */
const COLD_OPENS = 3;

async function seedMap(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.localStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.localStorage.setItem("pubmax:map-first-visit-arrival:v1", "dismissed");
    window.localStorage.setItem("pubmaxx:analytics-consent:v1", "denied");
    window.localStorage.setItem("pubmax:e2e-defer-shell:v1", "now");
  });
}

/** True when neither half of the map is still on the pre-tile backbuffer. */
async function fullViewportBasemapPainted(page: Page): Promise<boolean> {
  const map = page.locator(".maplibreMap");
  if ((await map.count()) === 0) return false;
  const frame = await map.screenshot();
  const { data, info } = await sharp(frame).removeAlpha().raw().toBuffer({
    resolveWithObject: true,
  });
  const halfW = Math.floor(info.width / 2);
  const sampleH = Math.min(220, info.height);
  const top = Math.floor((info.height - sampleH) / 2);

  const paintedShare = (startX: number, width: number): number => {
    let nonBackbuffer = 0;
    let total = 0;
    for (let y = 0; y < sampleH; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const index = ((top + y) * info.width + (startX + x)) * 3;
        const r = data[index]!;
        const g = data[index + 1]!;
        const b = data[index + 2]!;
        total += 1;
        const nearBlack = r < 18 && g < 18 && b < 18;
        if (!nearBlack) nonBackbuffer += 1;
      }
    }
    return total === 0 ? 0 : nonBackbuffer / total;
  };

  const leftShare = paintedShare(0, halfW);
  const rightShare = paintedShare(halfW, info.width - halfW);
  return leftShare >= 0.2 && rightShare >= 0.2;
}

async function paintedPinCount(page: Page): Promise<number> {
  return page.evaluate(() => {
    const probe = (
      window as typeof window & {
        __pubmaxPaintedMapTapPoints?: () => Array<unknown>;
      }
    ).__pubmaxPaintedMapTapPoints;
    return probe?.().length ?? 0;
  });
}

async function coldOpen(browser: Browser): Promise<{ tiles: number; pins: number }> {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
  });
  try {
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    await cdp.send("Network.emulateNetworkConditions", {
      offline: false,
      downloadThroughput: (1.6 * 1024 * 1024) / 8,
      uploadThroughput: (750 * 1024) / 8,
      latency: 150,
    });
    await seedMap(page);

    const started = Date.now();
    expect((await page.goto("/map"))?.status()).toBe(200);
    await expect
      .poll(() => fullViewportBasemapPainted(page), {
        message: "the map canvas paints tiles across the full viewport",
        timeout: 60_000,
      })
      .toBe(true);
    const tiles = Date.now() - started;
    await expect
      .poll(() => paintedPinCount(page), {
        message: "at least one pub pin or cluster is painted on the map",
        timeout: 60_000,
      })
      .toBeGreaterThan(0);
    return { tiles, pins: Date.now() - started };
  } finally {
    await context.close();
  }
}

test("cold /map paints tiles and pins within the lane gate on a throttled phone", async ({ browser }) => {
  test.setTimeout(120_000);
  const samples: Array<{ tiles: number; pins: number }> = [];
  const slowest = () => Math.max(samples.at(-1)!.tiles, samples.at(-1)!.pins);
  do samples.push(await coldOpen(browser));
  while (slowest() > PAINT_SLA_MS && samples.length < COLD_OPENS);

  console.log(`[mobile-map-tile-paint] ${samples.map(({ tiles, pins }) => `tiles=${tiles}ms pins=${pins}ms`).join(", ")}`);
  expect(slowest(), `every cold open was slow: ${JSON.stringify(samples)}`).toBeLessThanOrEqual(PAINT_SLA_MS);
});
