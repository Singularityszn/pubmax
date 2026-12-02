import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { chromium } from '@playwright/test';
import { observeFirstPricedPin } from './speedFirstPin.mjs';

test('records the visible priced pin before document loading completes', async () => {
  let release;
  const blocked = new Promise((resolve) => { release = resolve; });
  const server = createServer(async (request, response) => {
    if (request.url === '/block.js') {
      await blocked;
      response.end('');
      return;
    }
    response.setHeader('Content-Type', 'text/html');
    response.end('<button class="mapEarlyButton">£5</button><script src="/block.js"></script>');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE });
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await page.addInitScript(observeFirstPricedPin);
    const navigation = page.goto(`http://127.0.0.1:${server.address().port}/`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__speedFirstPricedPin != null);
    release();
    await navigation;
    const timings = await page.evaluate(() => ({ pin: window.__speedFirstPricedPin, dom: performance.getEntriesByType('navigation')[0].domContentLoadedEventStart }));
    assert.ok(timings.pin < timings.dom, JSON.stringify(timings));
  } finally {
    release();
    await browser?.close();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('records a visible priced canvas frame while remote tiles remain pending', async () => {
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE });
  try {
    for (const kind of ['pin', 'cluster']) {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
      await page.setContent('<div id="map" style="display:none"><canvas class="maplibregl-canvas" width="300" height="300"></canvas></div>');
      await page.evaluate((kind) => {
        window.__pubmaxPaintedMapTapPoints = Object.assign(() => [], {
          frame: () => [{ kind, priceGbp: 5, x: 100, y: 100 }],
        });
      }, kind);
      await page.evaluate(observeFirstPricedPin);
      for (const style of [
        'display:none', 'visibility:hidden', 'opacity:0', 'transform:scale(0)',
        'position:absolute;left:500px', 'position:absolute;left:-500px',
        'position:absolute;top:900px', 'position:absolute;top:-500px',
      ]) {
        await page.locator('#map').evaluate((map, style) => { map.style.cssText = style; }, style);
        const timestamp = await page.evaluate(async () => {
          await new Promise(requestAnimationFrame);
          return window.__speedFirstPricedPin;
        });
        assert.equal(timestamp, undefined, `${kind}: ${style}`);
      }
      await page.locator('#map').evaluate((map) => { map.style.cssText = ''; });
      const timestamp = await page.evaluate(async () => {
        await new Promise(requestAnimationFrame);
        return window.__speedFirstPricedPin;
      });
      assert.ok(Number.isFinite(timestamp), `${kind}: visible frame must be recorded before tiles settle`);
      await page.close();
    }
  } finally {
    await browser.close();
  }
});
