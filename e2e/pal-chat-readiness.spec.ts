import { expect, test, type Page } from '@playwright/test';
import { expectHydrated } from './helpers/streamedPage';
import { installDeterministicMapBasemap } from './helpers/mapNetworkFixtures';
import { ACCOUNTS, accessJwt, installAuthDoubles, signInForPlanner } from './helpers/authDoubles';

async function failThenRestore(page: Page, waitForRead?: () => Promise<void>) {
  await installAuthDoubles(page);
  let available = false;
  await page.route('**/api/auth/session', async route => {
    if (route.request().method() === 'GET') {
      await waitForRead?.();
      return available
        ? route.fulfill({ json: { hint: { maskedEmail: 'k***@example.test' } } })
        : route.fulfill({ status: 503, json: { error: 'Unavailable' } });
    }
    if (route.request().postDataJSON()?.action === 'redeem') {
      return route.fulfill({ json: { status: 'restored', session: { access_token: accessJwt(ACCOUNTS.A), refresh_token: ACCOUNTS.A.refreshToken } } });
    }
    return route.fallback();
  });
  return () => { available = true; };
}

test('an unresolved owner cannot accept a draft before a delayed account restore', async ({ page }) => {
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  let reading = false;
  const restore = await failThenRestore(page, () => { reading = true; return pending; });
  let releaseOpening!: () => void;
  const pendingOpening = new Promise<void>(resolve => { releaseOpening = resolve; });
  await page.route('**/api/pub-pal/chat', async route => {
    await pendingOpening;
    return route.fulfill({ json: { answer: 'Your saved night is ready.', cards: [], proposals: [], sources: [], conversationId: 'conv_readiness123' } });
  });
  await page.goto('/pal/chat');
  await expect.poll(() => reading).toBe(true);
  const field = page.getByRole('textbox', { name: 'Where, how many, what budget' });
  // No composer at all until the session answers: a disabled box still reads
  // as typeable, and for a signed-out drinker the gate then replaced it.
  await expect(field).toHaveCount(0);
  await expect(page.getByRole('group', { name: 'Pick a vibe' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Checking your account…' })).toBeVisible();
  restore();
  release();
  await expect(field).toBeEnabled();
  await field.click();
  await field.fill('A quiet night in Soho');
  await expect(field).toHaveValue('A quiet night in Soho');
  releaseOpening();
  await expect(page.getByText('Your saved night is ready.', { exact: true })).toBeVisible();
  await expect(field).toHaveValue('A quiet night in Soho');
});

test('retry restores the chat draft without a reload', async ({ page }) => {
  const restore = await failThenRestore(page);
  await page.goto('/pal/chat?draft=Quiet%20pub%20in%20Soho');
  const field = page.getByRole('textbox', { name: 'Where, how many, what budget' });
  await expect(page.getByRole('heading', { name: "We couldn't check your account." })).toBeVisible();
  await expect(field).toHaveCount(0);
  const opened = await page.evaluate(() => performance.timeOrigin);
  restore();
  await page.getByRole('button', { name: 'Try again', exact: true }).click();
  await expect(field).toBeEnabled();
  await expect(field).toHaveValue('Quiet pub in Soho');
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(opened);
});

test('retry restores the open Pal sheet', async ({ page }) => {
  const restore = await failThenRestore(page);
  await installDeterministicMapBasemap(page);
  await page.goto('/map');
  await page.locator('a[href="/pal"]:visible').first().click();
  const sheet = page.getByRole('dialog', { name: 'Pub Pal' });
  await expect(sheet).toContainText("We couldn't check your account.");
  await expect(sheet.getByRole('textbox')).toHaveCount(0);
  restore();
  await sheet.getByRole('button', { name: 'Try again' }).click();
  await expect(sheet.getByRole('textbox', { name: 'Ask Pal' })).toBeEnabled();
});

test('a single first draft survives delayed client loading and submits once', async ({ page }) => {
  await signInForPlanner(page);
  let release!: () => void;
  const loading = new Promise<void>(resolve => { release = resolve; });
  let scripts = 0;
  await page.route(/\/_next\/static\/.*\.js(?:\?.*)?$/, async route => {
    scripts += 1;
    await loading;
    await route.continue();
  });
  let posts = 0;
  page.on('request', request => {
    if (new URL(request.url()).pathname === '/api/pub-pal/chat' && request.method() === 'POST') posts += 1;
  });
  await page.goto('/pal/chat', { waitUntil: 'commit' });
  const field = page.getByRole('textbox', { name: 'Where, how many, what budget' });
  await expect(page.getByRole('heading', { name: 'Checking your account…' })).toBeVisible();
  await expect.poll(() => scripts).toBeGreaterThan(0);
  await expect(field).toHaveCount(0);
  release();
  await expect(field).toBeEnabled();
  await field.click();
  await field.fill('cheap pint near Bank');
  await expect(page.getByRole('button', { name: 'Ask', exact: true })).toBeEnabled({ timeout: 20_000 });
  await expect(field).toHaveValue('cheap pint near Bank');
  await page.getByRole('button', { name: 'Ask', exact: true }).click();
  await expect(page.locator('.palChatRow--user')).toHaveCount(1);
  await expect.poll(() => posts).toBe(1);
  await expect(page.locator('.palChatBubble--pending')).toHaveCount(0);
});

test('a late Tonight card cannot move Ask out from under a press', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 960 });
  await signInForPlanner(page);
  let showTonight!: () => void;
  const held = new Promise<void>(resolve => { showTonight = resolve; });
  await page.route('**/api/whats-on?**', async route => {
    await held;
    await route.fulfill({ json: { rows: [], servedAt: new Date().toISOString() } });
  });
  const ask = page.getByRole('button', { name: 'Ask', exact: true });
  const question = 'Plan a crawl in Soho for 4';
  try {
    await page.goto('/pal/chat');
    await page.getByRole('textbox', { name: 'Where, how many, what budget' }).fill(question);
    await expect(ask).toBeEnabled();
    await expectHydrated(ask);
    await ask.hover();
    await page.mouse.down();
  } finally {
    showTonight();
  }
  await expect(page.getByRole('note', { name: 'Tonight at a glance' })).toBeVisible();
  await page.mouse.up();
  await expect(page.locator('.palChatRow--user')).toHaveText(question);
});
