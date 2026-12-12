import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { chromium } from '@playwright/test';
import { observeFirstPricedPin } from './speedFirstPin.mjs';

test('keeps the early HTML price separate from the map paint signal', async () => {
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
    await page.locator('.mapEarlyButton').waitFor();
    assert.equal(await page.evaluate(() => window.__speedFirstPricedPin), undefined);
    await page.evaluate(() => {
      performance.mark('pubmax:priced-pin-painted');
      window.dispatchEvent(new Event('pubmax:priced-pin-painted'));
    });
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
