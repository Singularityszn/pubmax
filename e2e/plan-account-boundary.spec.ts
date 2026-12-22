import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { type Session, type SupabaseClient } from '@supabase/supabase-js';
import { type Page, type Route } from '@playwright/test';
import { test, expect } from './helpers/ownClientIp';
import { type Stub, ACCOUNTS, AUTH_STORAGE_KEY, DEVICE_ACCOUNTS_KEY, accessJwt, installAuthDoubles, seedSignedIn, signInForPlanner, switchRememberedAccount } from './helpers/authDoubles';
import { createPlanIntakeDraft, skipRemainingPlanIntake } from '../lib/planIntake';
import { DEFAULT_PAL_DRAFT } from '../lib/pubPal';
import { MAGIC_LINK_SENT_MESSAGE } from '../lib/passwordlessAuth';

import { claimPublicHandle, completeRealPlanHostOnboarding, expectRealPlanAccountReadCookie, seedRealPlanHost } from './helpers/realPlanAuth';
import { emailedSignInLink } from "./helpers/emailedSignInLink";
import { openPlanSuggestions } from "./helpers/planDescribeFirst";
import { expectHydrated } from "./helpers/streamedPage";
// Oracle: #2539 and the recorded account-departure decisions. A departing
// person's unpublished Plan must not survive, while their Pal survives a
// transient provider sign-out. Cases that save use genuine disposable accounts.
// Other cases double only the provider. All cases call the app's real API. Delays hold
// real API responses to exercise cancellation at each asynchronous boundary.
test.describe.configure({ timeout: 120_000 });
test.use({ actionTimeout: 15_000, serviceWorkers: 'block' });
const EVIDENCE = process.env.PUBMAX_TEST_EVIDENCE_DIR;
const QUERY = '#plan-describe-first-query';
const STOPS = ['venue-1ufn31x', 'venue-1t8siin', 'venue-xiesdn'];
const REQUEST = 'Three pubs in Soho';

test.afterEach(async ({ page }, info) => {
  if (EVIDENCE && info.status !== info.expectedStatus && !page.isClosed()) {
    await page.screenshot({ path: `${EVIDENCE}/failed-${info.title.replace(/[^a-z0-9]+/gi, '-').slice(0, 100)}.png`, fullPage: true });
  }
});

// A guest draft is the recovered Plan with no account stamped on the device.
async function seed(page: Page, account: 'A' | null = 'A', recovery: boolean | 'guest' = false) {
  const auth = await installAuthDoubles(page);
  if (account) await seedSignedIn(page, account);
  await seedDraftStorage(page, ACCOUNTS, recovery);
  return auth;
}

type BoundaryAccount = { id: string; handle: string; email: string; name: string; refreshToken: string };
type BoundaryAccounts = Record<'A' | 'B', BoundaryAccount>;

async function seedDraftStorage(page: Page, accounts: BoundaryAccounts, recovery: boolean | 'guest') {
  const draft = skipRemainingPlanIntake(createPlanIntakeDraft({ kind: 'patch', id: 'soho' }));
  draft.answers.accessibilityNeeds = ['step-free'];
  draft.settledSteps = [...new Set([...draft.settledSteps, 'accessibility' as const])];
  draft.skippedSteps = draft.skippedSteps.filter(step => step !== 'accessibility');
  await page.addInitScript(({ accounts, accountsKey, pal, recovery, draft, stops }) => {
    if (sessionStorage.getItem('plan-boundary-seeded')) return;
    sessionStorage.setItem('plan-boundary-seeded', 'yes');
    for (const [key, value] of Object.entries({
      'pubmax-theme': 'light', 'pubmax-tour-v1-done': '1',
      'pubmax:map-first-visit-arrival:v1': 'dismissed', 'pubmax_onboarding_dismissed': '1',
    })) localStorage.setItem(key, value);
    localStorage.setItem(accountsKey, JSON.stringify(Object.values(accounts).map(a => ({
      userId: a.id, refreshToken: a.refreshToken, email: a.email, handle: a.handle, lastActiveAt: Date.now(),
    }))));
    if (!recovery) return;
    if (recovery !== 'guest') {
      localStorage.setItem('pubmax_account_owner', accounts.A.id);
      localStorage.setItem('pubmax_pub_pal_v1', JSON.stringify(pal));
      localStorage.setItem('pubmax:plan-host-name:v1', 'A private remembered host');
      localStorage.setItem('pubmaxx.night-profile.v1:device', JSON.stringify({ source: 'account', profile: 'A retained profile' }));
      localStorage.setItem('pubmax:pal-quest-stamps:v1', JSON.stringify({ stamps: ['A saved stamp'] }));
      localStorage.setItem('pubmax:optimistic-spill-posts:v1', JSON.stringify([{ id: 'A pending Pint Drop' }]));
    }
    localStorage.setItem('pubmax:plan-intake:v1', JSON.stringify({ storageVersion: 1,
      savedAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 86400000).toISOString(), draft,
    }));
    localStorage.setItem('pubmaxx:plan-route-draft:v1', JSON.stringify({
      stops: stops.map(venueId => ({ venueId, venueName: venueId })),
    }));
    sessionStorage.setItem('pubmaxx:plan-draft:v1', JSON.stringify({
      title: 'A recovered title', creatorName: 'A private remembered host',
      startTime: new Date(Date.now() + 86400000).toISOString().slice(0, 16),
      conciergeQuery: 'A recovered request',
      stops: stops.map((venueId, key) => ({ key, venueId, venueName: venueId })),
      requestIntake: draft,
    }));
  }, { accounts, accountsKey: DEVICE_ACCOUNTS_KEY, draft, stops: STOPS, recovery,
    pal: { ...DEFAULT_PAL_DRAFT, id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', ownerId: accounts.A.id, name: 'Retained Ripley' },
  });
}

const planner = (page: Page) => page.getByRole('heading', { level: 1, name: 'Plan a pub crawl' });
const GUEST_LINE = 'Draft on this device. Sign in to save and share.';
async function shot(page: Page, name: string) {
  if (EVIDENCE) await page.screenshot({ path: `${EVIDENCE}/${name}.png`, fullPage: true });
}
async function signedIn(page: Page, account: 'A' | 'B', accounts: BoundaryAccounts = ACCOUNTS) {
  await expect(page.getByRole('button', { name: `Account options for ${accounts[account].name}`, exact: true })).toBeVisible();
}
async function providerSignsIn(page: Page, account: 'A' | 'B' | null, event?: string) {
  const user = account ? ACCOUNTS[account] : null;
  await page.evaluate(({ key, user, jwt, event }) => {
    const session = user ? { access_token: jwt, refresh_token: user.refreshToken, expires_in: 3600,
      expires_at: Math.floor(Date.now() / 1000) + 3600, token_type: 'bearer',
      user: { id: user.id, email: user.email, aud: 'authenticated', role: 'authenticated',
        app_metadata: {}, user_metadata: { full_name: user.name } },
    } : null;
    if (session) localStorage.setItem(key, JSON.stringify(session));
    else localStorage.removeItem(key);
    // The provider writes from another tab. A signed-out page loads the auth SDK
    // only when that storage event says a session exists.
    window.dispatchEvent(new StorageEvent('storage', { key, newValue: localStorage.getItem(key), storageArea: localStorage }));
    const channel = new BroadcastChannel(key);
    channel.postMessage({ event: event ?? (session ? 'SIGNED_IN' : 'SIGNED_OUT'), session });
    setTimeout(() => channel.close(), 100);
  }, { key: AUTH_STORAGE_KEY, user, jwt: user ? accessJwt(user) : null, event });
}
async function providerEvent(page: Page, account: 'A' | 'B' | null, event?: string) {
  await providerSignsIn(page, account, event);
  if (account) await signedIn(page, account);
  else await expect(page.getByRole('button', { name: /Account options/ })).toHaveCount(0);
}
/** The real password form on /login. Only its server answer is doubled. */
async function signInWithPassword(page: Page, auth: Stub, account: 'A' | 'B', handle?: null) {
  await page.route('**/api/auth/handle-password', route => route.fulfill({ json: { status: 'signed_in',
    session: { access_token: accessJwt(ACCOUNTS[account]), refresh_token: ACCOUNTS[account].refreshToken } } }));
  await page.getByRole('tab', { name: 'Sign in', exact: true }).click();
  await page.getByTestId('e2e-login-toggle').click();
  await page.getByTestId('e2e-login-handle').fill(ACCOUNTS[account].handle);
  await page.getByTestId('e2e-login-password').fill('a-disposable-password');
  await auth.signedInAs(account);
  if (handle === null) auth.setServerHandle(null);
  await page.getByTestId('e2e-login-submit').click();
}
/**
 * Provider sign-in starts only on the public address, so the local server answers for it.
 * Playwright does not intercept what follows a redirect, so a page makes each move and nothing reaches the real site.
 */
const PUBLIC_SITE = 'https://pubmaxxing.com';
const moveTo = (route: Route, url: string) => route.fulfill({ contentType: 'text/html', body: `<script>location.replace(${JSON.stringify(url)} + location.hash)</script>` });
async function serveAsPublicSite(page: Page, local: string) {
  await page.route(`${PUBLIC_SITE}/**`, async route => {
    const asked = new URL(route.request().url());
    const response = await route.fetch({ url: local + asked.pathname + asked.search, maxRedirects: 0 });
    const next = response.headers().location;
    if (!next) return route.fulfill({ response });
    const to = new URL(next, local);
    return moveTo(route, PUBLIC_SITE + to.pathname + to.search);
  });
}
/** The provider sends this tab back to the app's own callback with the account's tokens. */
async function providerReturns(page: Page, account: 'A' | 'B') {
  await page.route('**/auth/v1/authorize**', route => {
    const back = new URL(new URL(route.request().url()).searchParams.get('redirect_to')!);
    back.hash = new URLSearchParams({ access_token: accessJwt(ACCOUNTS[account]), refresh_token: ACCOUNTS[account].refreshToken,
      expires_in: '3600', token_type: 'bearer', type: 'signup' }).toString();
    return moveTo(route, back.href);
  });
}
const savedQuery = (page: Page) => page.evaluate(() => {
  const raw = sessionStorage.getItem('pubmax:plan-draft:v2');
  return raw ? JSON.parse(raw).draft.conciergeQuery : null;
});

async function seedRealBoundaryAccounts(page: Page, recovery: boolean, ownClientIp: string) {
  const hosts: Awaited<ReturnType<typeof seedRealPlanHost>>[] = [];
  const extraContexts: ReturnType<Page['context']>[] = [];
  const extraPages: Page[] = [];
  const cleanup = async () => {
    const results = await Promise.allSettled([
      page.close(),
      ...extraPages.map(extra => extra.close()),
      ...extraContexts.map(context => context.close()),
    ]);
    results.push(...await Promise.allSettled(hosts.map(host => host.cleanup())));
    if (results.some(result => result.status === 'rejected')) throw new Error('Disposable boundary actor cleanup failed.');
  };
  try {
    const storageKey = `sb-${new URL(process.env.PW_DISPOSABLE_SUPABASE_URL!).hostname.split('.')[0]}-auth-token`;
    const readSession = (actor: Page) => actor.evaluate(key => JSON.parse(localStorage.getItem(key)!) as Session, storageKey);
    const hostA = await seedRealPlanHost(page);
    hosts.push(hostA);
    const handleA = await completeRealPlanHostOnboarding(page);
    const sessionA = await readSession(page);
    const otherContext = await page.context().browser()!.newContext({
      baseURL: new URL(page.url()).origin, serviceWorkers: 'block',
      extraHTTPHeaders: { 'x-real-ip': ownClientIp },
    });
    extraContexts.push(otherContext);
    const otherPage = await otherContext.newPage();
    const hostB = await seedRealPlanHost(otherPage);
    hosts.push(hostB);
    const handleB = await completeRealPlanHostOnboarding(otherPage);
    const sessionB = await readSession(otherPage);
    await otherContext.close();
    extraContexts.pop();
    const account = (session: Session, handle: string): BoundaryAccount => ({
      id: session.user.id, email: session.user.email!, refreshToken: session.refresh_token,
      handle, name: `@${handle}`,
    });
    const accounts = { A: account(sessionA, handleA), B: account(sessionB, handleB) };
    expect(sessionA.user.id === hostA.userId && sessionB.user.id === hostB.userId).toBe(true);
    await expectRealPlanAccountReadCookie(page.context());
    await seedDraftStorage(page, accounts, recovery);
    let providerPage: Page | undefined;
    // A second same-origin tab runs the installed SDK. Its storage writes and
    // BroadcastChannel notifications reach the mounted planner naturally.
    const providerSession = async (next: Session | null | 'prepare') => {
      if (!providerPage) {
        providerPage = await page.context().newPage();
        extraPages.push(providerPage);
        await providerPage.goto(new URL('/robots.txt', page.url()).href);
        await providerPage.setContent('<!doctype html><title>Disposable provider tab</title>');
        await providerPage.evaluate(`${readFileSync(resolve('node_modules/@supabase/supabase-js/dist/umd/supabase.js'), 'utf8')}\nwindow.supabase = supabase;`);
      }
      await providerPage.evaluate(async ({ next, url, key }) => {
        const scope = window as unknown as {
          supabase: { createClient: (url: string, key: string, options: { auth: { autoRefreshToken: boolean } }) => SupabaseClient };
          boundaryAuthClient?: SupabaseClient;
        };
        const client = scope.boundaryAuthClient ??= scope.supabase.createClient(url, key, { auth: { autoRefreshToken: false } });
        await client.auth.getSession();
        if (next === 'prepare') return;
        const events: string[] = [];
        const { data: { subscription } } = client.auth.onAuthStateChange(event => { events.push(event); });
        try {
          const result = next ? await client.auth.setSession(next) : await client.auth.signOut({ scope: 'local' });
          if (result.error) {
            throw new Error(`The genuine provider request failed: ${result.error.name}, status ${result.error.status ?? 0}.`);
          }
          if (!events.includes(next ? 'SIGNED_IN' : 'SIGNED_OUT')) {
            throw new Error('The genuine SDK did not publish its session change.');
          }
        } finally { subscription.unsubscribe(); }
      }, { next, url: process.env.PW_DISPOSABLE_SUPABASE_URL!, key: process.env.PW_DISPOSABLE_PUBLISHABLE_KEY! });
    };
    return {
      accounts, cleanup,
      signOut: async () => {
        const persisted = page.waitForResponse(response => response.request().method() === 'POST'
          && new URL(response.url()).pathname === '/api/auth/session');
        void persisted.catch(() => undefined);
        await providerSession('prepare');
        expect((await persisted).ok()).toBe(true);
        await page.context().clearCookies({ name: 'pubmax_session_resume' });
        await providerSession(null);
        await expect(page.getByRole('button', { name: /Account options/ })).toHaveCount(0);
      },
      signInB: async () => { await providerSession(sessionB); await signedIn(page, 'B', accounts); },
      switchToB: async () => {
        await page.getByRole('button', { name: /Account options/ }).first().click();
        const menu = page.locator('.authAccountMenu');
        await expect(menu.getByRole('button', { name: `Sign out of @${accounts.A.handle}`, exact: true })).toBeVisible();
        await menu.getByRole('button', { name: 'Switch account', exact: true }).click();
        const target = menu.locator('.authSwitcherRow').filter({ has: page.getByText(`@${accounts.B.handle}`, { exact: true }) });
        await target.click();
        await expect(menu.getByRole('button', { name: `Sign out of @${accounts.B.handle}`, exact: true })).toBeVisible();
        await expect(target).toHaveCount(0);
        await signedIn(page, 'B', accounts);
      },
    };
  } catch (error) {
    await cleanup();
    throw error;
  }
}

for (const departure of ['provider sign-out', 'account switch']) {
test(`${departure} clears the mounted recovered Plan and host before B starts clean`, { tag: '@disposable-plan-auth' }, async ({ page, ownClientIp }) => {
  const actors = await seedRealBoundaryAccounts(page, true, ownClientIp);
  const accounts = actors.accounts;
  try {
    await page.goto('/plan');
    await signedIn(page, 'A', accounts);
    await expect(page.locator('.planStop')).toHaveCount(3);
    await expect(page.getByText(`Shown on the invite as @${accounts.A.handle}`, { exact: true })).toBeVisible();
    await page.locator('#plan-title').fill('A private title');
    await page.getByRole('button', { name: 'Tune details', exact: true }).click();
    await page.locator('#plan-concierge-query').fill('A private recovered request');
    await page.getByRole('dialog', { name: 'Tune details', exact: true }).getByRole('button', { name: /Close/ }).click();
    await expect.poll(() => savedQuery(page)).toBe('A private recovered request');
    const form = await page.locator('form.planComposer').elementHandle();
    const retained = await page.evaluate(() => Object.fromEntries([
      'pubmax_pub_pal_v1', 'pubmaxx.night-profile.v1:device', 'pubmax:pal-quest-stamps:v1', 'pubmax:optimistic-spill-posts:v1',
    ].map(key => [key, localStorage.getItem(key)])));
    await shot(page, `${departure}-recovered-plan-a`);
    if (departure === 'provider sign-out') {
      await actors.signOut();
    }
    else await actors.switchToB();
    await expect.poll(() => form!.evaluate(el => el.isConnected)).toBe(false);
    // Signed out, an empty guest planner stands where the Plan was.
    if (departure === 'provider sign-out') await expect(page.getByText(GUEST_LINE, { exact: true })).toBeVisible();
    else {
      await openPlanSuggestions(page);
      await expect(page.locator(QUERY)).toHaveValue('');
    }
    await expect(page.locator('.planStop')).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem('pubmax:plan-host-name:v1'))).toBeNull();
    if (departure === 'provider sign-out') expect(await page.evaluate(() => Object.fromEntries([
      'pubmax_pub_pal_v1', 'pubmaxx.night-profile.v1:device', 'pubmax:pal-quest-stamps:v1', 'pubmax:optimistic-spill-posts:v1',
    ].map(key => [key, localStorage.getItem(key)])))).toEqual(retained);
    await shot(page, `${departure}-plan-cleared`);
    if (departure === 'provider sign-out') await actors.signInB();
    await openPlanSuggestions(page);
    await expect(page.locator(QUERY)).toHaveValue('');
    await openPlanSuggestions(page);
    await page.locator(QUERY).fill('B own request');
    await expect.poll(() => savedQuery(page)).toBe('B own request');
    const storage = await page.evaluate(() => JSON.stringify({ ...sessionStorage }) + JSON.stringify({ ...localStorage }));
    expect(storage.includes('A private title')).toBe(false);
    expect(storage.includes('A private recovered request')).toBe(false);
    expect(storage.includes('A private remembered host')).toBe(false);
    expect(storage.includes('step-free')).toBe(false);
    await shot(page, `${departure}-plan-b`);
    await generate(page);
    await expect(page.getByText(`Shown on the invite as @${accounts.B.handle}`, { exact: true })).toBeVisible();
    const creation = page.waitForResponse(response => response.request().method() === 'POST'
      && new URL(response.url()).pathname === '/api/plans');
    await page.getByRole('button', { name: 'Lock it in', exact: true }).click();
    expect((await creation).status()).toBe(201);
    await expect(page).toHaveURL(/\/plan\/[a-f0-9-]+#share/, { timeout: 30_000 });
    const planId = new URL(page.url()).pathname.split('/').at(-1)!;
    await expect.poll(async () => (await page.context().cookies()).some(cookie => cookie.name === `pubmax_plan_member_${planId}`)).toBe(true);
    expect(await page.evaluate(() => localStorage.getItem('pubmax:plan-host-name:v1'))).toBeNull();
    await shot(page, `${departure}-b-published-own-name`);
  } finally { await actors.cleanup(); }
});
}

for (const parameter of ['query', 'describe', 'occasion']) {
  test(`${parameter} URL handoff is consumed when the mounted account changes`, async ({ page }) => {
    await seed(page);
    let requests = 0;
    page.on('request', request => { if (request.url().endsWith('/api/plans/generate')) requests++; });
    await page.goto(`/plan?${parameter}=${encodeURIComponent(parameter === 'occasion' ? 'quiet' : REQUEST)}&from=pal#request`);
    await signedIn(page, 'A');
    if (parameter === 'query') {
      await expect.poll(() => requests).toBeGreaterThan(0);
      // Restoring the provider session can cancel the request started before
      // identity resolved. R7 requires cancellation and an available retry.
      await expect.poll(async () => (await page.locator('.planStop').count() === 3)
        || (await page.getByRole('button', { name: 'Make a plan', exact: true }).and(page.locator(':enabled')).count()) > 0).toBe(true);
      if (await page.locator('.planStop').count() === 0) {
        await page.getByRole('button', { name: 'Make a plan', exact: true }).click();
      }
      await expect(page.locator('.planStop')).toHaveCount(3, { timeout: 30_000 });
    }
    const count = requests;
    await switchRememberedAccount(page, 'A', 'B');
    await openPlanSuggestions(page);
    await expect(page.locator(QUERY)).toHaveValue('');
    await expect(page.locator('.planStop')).toHaveCount(0);
    expect(new URL(page.url()).searchParams.has(parameter)).toBe(false);
    expect(new URL(page.url()).searchParams.get('from')).toBe('pal');
    await openPlanSuggestions(page);
    await page.locator(QUERY).fill('B own new request');
    await expect.poll(() => savedQuery(page)).toBe('B own new request');
    expect(requests).toBe(count);
    await shot(page, `url-${parameter}-b`);
  });
}

test('refreshing the same account preserves the mounted request and its saved draft', async ({ page }) => {
  await seed(page);
  await page.goto('/plan');
  await signedIn(page, 'A');
  await openPlanSuggestions(page);
  await page.locator(QUERY).fill('A same-account request');
  await expect.poll(() => savedQuery(page)).toBe('A same-account request');
  const form = await page.locator('form.planComposer').elementHandle();
  await providerEvent(page, 'A', 'TOKEN_REFRESHED');
  expect(await form!.evaluate(el => el.isConnected)).toBe(true);
  await expect(page.locator(QUERY)).toHaveValue('A same-account request');
  expect(await savedQuery(page)).toBe('A same-account request');
  await shot(page, 'same-account-refresh-preserves-request');
});

async function generate(page: Page) {
  await openPlanSuggestions(page);
  await page.locator(QUERY).fill(REQUEST);
  await page.getByRole('button', { name: 'Plan it', exact: true }).click();
  await expect(page.locator('.planStop')).toHaveCount(3, { timeout: 60_000 });
}

// Delay a genuine response, without replacing the generator or Plan store.
function holdResponse(page: Page, pattern: string, method: string) {
  let release!: () => void;
  const released = new Promise<void>(resolve => { release = resolve; });
  let responseState = 'waiting';
  const ready = async () => expect.poll(() => responseState, { timeout: 30_000 }).toBe('ready');
  let completed!: () => void;
  const done = new Promise<void>(resolve => { completed = resolve; });
  let intercepted = false;
  const install = page.route(pattern, async (route: Route) => {
    if (intercepted || route.request().method() !== method) return route.fallback();
    intercepted = true;
    try {
      const response = await route.fetch();
      expect(response.ok(), await response.text()).toBe(true);
      responseState = 'ready';
      await released;
      // The product aborts the browser request at the auth boundary.
      await route.fulfill({ response }).catch(() => undefined);
    } finally { completed(); }
  });
  return { install, ready, release, done };
}

function holdRealPlanResponse(page: Page, stage: 'creation' | 'metadata', ownClientIp: string) {
  const pattern = stage === 'creation' ? '**/api/plans' : '**/api/plans/*';
  const method = stage === 'creation' ? 'POST' : 'PATCH';
  let release!: () => void;
  const released = new Promise<void>(resolve => { release = resolve; });
  let signalReady!: () => void;
  let failReady!: (error: unknown) => void;
  const ready = new Promise<void>((resolve, reject) => { signalReady = resolve; failReady = reject; });
  void ready.catch(() => undefined);
  let complete!: () => void;
  const done = new Promise<void>(resolve => { complete = resolve; });
  let intercepted = false;
  const handler = async (route: Route) => {
    if (intercepted || route.request().method() !== method) return route.fallback();
    intercepted = true;
    try {
      const response = await route.fetch({ headers: { ...route.request().headers(), 'x-real-ip': ownClientIp } });
      expect(response.ok(), `the genuine ${stage} response succeeds before it is held`).toBe(true);
      signalReady();
      await released;
      // Auth departure aborts the original request. Fulfill still delivers
      // the stale result when the browser has not yet observed that abort.
      await route.fulfill({ response }).catch(() => undefined);
    } catch (error) { failReady(error); }
    finally { complete(); }
  };
  return {
    install: page.route(pattern, handler), ready: () => ready, release, done,
    dispose: async () => {
      release();
      await page.unroute(pattern, handler);
      if (intercepted) await done;
    },
  };
}

test('explicit sign-out clears the open Plan before the cookie deletion finishes', async ({ page }) => {
  await seed(page);
  await page.goto('/plan');
  await signedIn(page, 'A');
  await openPlanSuggestions(page);
  await page.locator(QUERY).fill('A private sign-out request');
  await expect.poll(() => savedQuery(page)).toBe('A private sign-out request');
  await page.evaluate(() => localStorage.setItem('pubmax:plan-host-name:v1', 'A remembered sign-out host'));
  const hold = holdResponse(page, '**/api/auth/session', 'DELETE');
  await hold.install;
  await page.getByRole('button', { name: /Account options/ }).first().click();
  await page.locator('.authAccountMenu').getByRole('button', { name: `Sign out of @${ACCOUNTS.A.handle}`, exact: true }).click();
  try {
    await hold.ready();
    // Signed out, the planner stays open for a guest, empty.
    await expect(page.locator(QUERY)).toHaveValue('');
    expect(await savedQuery(page)).toBeNull();
    expect(await page.evaluate(() => localStorage.getItem('pubmax:plan-host-name:v1'))).toBeNull();
    await shot(page, 'explicit-signout-cookie-pending');
    hold.release();
    await hold.done;
    await signedIn(page, 'B');
    await openPlanSuggestions(page);
    await expect(page.locator(QUERY)).toHaveValue('');
    await shot(page, 'explicit-signout-switched-b');
  } finally { hold.release(); }
});

// A provider redirect returns to `from` on a fresh document, so the first
// sign-in binds on the Plan page. An in-page sign-in binds on /login and then
// opens `from`. The Save door keeps the tab's guest draft through either, and
// the Save it was tapped for runs once on the way back.
for (const width of [390, 1440]) {
  test(`a guest draft survives header sign-in at ${width} without saving automatically`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const auth = await seed(page, null);
    let saves = 0;
    await page.route("**/api/plans", route => {
      if (route.request().method() !== "POST") return route.fallback();
      saves++;
      return route.fulfill({ status: 503, json: { code: "UNAVAILABLE" } });
    });
    await page.goto("/plan");
    await generate(page);
    const stops = page.locator(".planStop");
    await expect(stops).toHaveCount(3);
    const names = await stops.allTextContents();
    await shot(page, `guest-before-header-${width}`);
    const markerKey = "pubmax:plan-sign-in:v1";
    await page.evaluate(key => sessionStorage.setItem(key, JSON.stringify({ at: 1, owner: null })), markerKey);
    await page.locator(".authUserNav .authCompactTrigger:visible").click();
    if (width === 390) await page.getByRole("link", { name: "More ways to sign in" }).click();
    else {
      await expect(page.locator(".authMenu:visible")).toBeVisible();
      expect(await page.evaluate(key => JSON.parse(sessionStorage.getItem(key)!).at, markerKey)).toBe(1);
      await page.getByRole("link", { name: "Open full sign-in page" }).click();
    }
    await expect(page).toHaveURL(/\/login\?/);
    await signInWithPassword(page, auth, "A");
    await expect(page.getByText(`Shown on the invite as @${ACCOUNTS.A.handle}`, { exact: true })).toBeVisible();
    await expect(stops).toHaveText(names);
    await shot(page, `guest-after-header-${width}`);
    expect(saves).toBe(0);
  });
}

test('a guest Plan open in this tab never shows for an account that signs in from another tab', async ({ page }) => {
  const auth = await seed(page, null);
  await page.goto('/plan');
  await generate(page);
  await expect(page.getByText(GUEST_LINE, { exact: true })).toBeVisible();
  await page.evaluate(() => {
    const seen = window as unknown as { mixedFrames: number };
    seen.mixedFrames = 0;
    const watch = () => {
      if (document.querySelector('[aria-label^="Account options for"]') && document.querySelector('.planStop')) seen.mixedFrames += 1;
      requestAnimationFrame(watch);
    };
    watch();
  });
  await providerEvent(page, 'B');
  await expect(page.locator('.planStop')).toHaveCount(0);
  await expect(page.getByText('We cleared the plan started here before you signed in.', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { mixedFrames: number }).mixedFrames)).toBe(0);
  await shot(page, 'guest-plan-cleared-for-another-account');
  await auth.signedInAs('B');
  await page.reload();
  await signedIn(page, 'B');
  await expect(planner(page)).toBeVisible();
  await expect(page.locator('.planStop')).toHaveCount(0);
});

test('a guest who opens their own emailed link keeps the Plan when the proof comes after the account', async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 1024, height: 844 });
  await seed(page, null);
  await serveAsPublicSite(page, baseURL!);
  await page.goto(`${PUBLIC_SITE}/plan`);
  await generate(page);
  const stops = await page.locator('.planStop__name').allTextContents();
  await page.route('**/auth/v1/otp**', route => route.fulfill({ json: {} }));
  await page.locator('.authUserNav .authCompactTrigger:visible').click();
  const email = page.getByPlaceholder('you@example.com').and(page.locator(':visible'));
  await email.fill('guest@example.test');
  const asked = page.waitForRequest('**/auth/v1/otp**');
  await email.press('Enter');
  const attemptId = new URL(new URL((await asked).url()).searchParams.get('redirect_to')!).searchParams.get('_authAttempt');
  await providerSignsIn(page, 'A');
  await expect(page.getByText('Checking your saved plan…', { exact: true })).toBeVisible();
  await expect(page.locator('.planStop')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Lock it in', exact: true })).toHaveCount(0);
  await page.evaluate(proof => {
    localStorage.setItem('pubmax:link-sign-in:v1', proof);
    window.dispatchEvent(new StorageEvent('storage', { key: 'pubmax:link-sign-in:v1', newValue: proof, storageArea: localStorage }));
  }, JSON.stringify({ attemptId, userId: ACCOUNTS.A.id }));
  await signedIn(page, 'A');
  await expect(page.locator('.planStop__name')).toHaveText(stops);
});

for (const door of ['provider return', 'login page'] as const) {
test(`a guest draft survives the first sign-in from the Save door through the ${door}`, async ({ page, baseURL }) => {
  const site = door === 'provider return' ? PUBLIC_SITE : '';
  if (site) await serveAsPublicSite(page, baseURL!);
  const auth = await seed(page, null);
  // The keyless server keeps no handle for a doubled account. Count the Save and keep the draft.
  const creations: { stops?: unknown[] }[] = [];
  await page.route('**/api/plans', async route => {
    if (route.request().method() !== 'POST') return route.fallback();
    creations.push(route.request().postDataJSON());
    await route.fulfill({ status: 503, json: { error: 'Try again.', code: 'UNAVAILABLE', retryable: true } });
  });
  await page.route('**/api/auth/providers**', route => route.fulfill({ json: { google: true, apple: false, microsoft: false } }));
  await page.goto(`${site}/plan`);
  await generate(page);
  await expect(page.getByText(GUEST_LINE, { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Lock it in', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'Sign in to save', exact: true });
  await expect(sheet).toBeVisible();
  await shot(page, `${door}-guest-save-asks-for-sign-in`);
  await sheet.getByRole('button', { name: 'More sign-in options', exact: true }).click();
  await expect(page).toHaveURL(/\/login\?from=%2Fplan%3FresumePlanAction%3D/);
  expect(creations).toHaveLength(0);
  expect(await page.evaluate(() => sessionStorage.getItem('pubmax:plan-sign-in:v1'))).not.toBeNull();
  if (door === 'login page') await signInWithPassword(page, auth, 'A');
  else {
    await providerReturns(page, 'A');
    await page.getByRole('button', { name: /Google/ }).click();
  }
  await expect(page).toHaveURL(/\/plan$/);
  await signedIn(page, 'A');
  expect(await page.evaluate(() => sessionStorage.getItem('pubmax:plan-sign-in:v1'))).toBeNull();
  await expect(page.locator('.planStop')).toHaveCount(3);
  await expect(page.getByText(`Shown on the invite as @${ACCOUNTS.A.handle}`, { exact: true })).toBeVisible();
  await expect.poll(() => creations.length).toBe(1);
  expect(creations[0]?.stops).toHaveLength(3);
  await shot(page, `${door}-guest-plan-back-after-sign-in`);
});
}

async function askForEmailedLink(page: Page): Promise<string> {
  const email = `plan-guest-${randomBytes(8).toString('hex')}@example.test`;
  const form = page.locator('form.authMagicLink');
  await expectHydrated(form.locator('input[type="email"]'));
  await form.locator('input[type="email"]').fill(email);
  await form.locator('button[type="submit"]').click();
  await expect(page.getByText(MAGIC_LINK_SENT_MESSAGE)).toBeVisible();
  return emailedSignInLink(page, email);
}

/** Only this tab holds a Plan that was built by hand. A generated route is on the device too. */
async function buildByHand(page: Page) {
  for (const pub of ['The Black Cap', 'The Dog & Duck']) {
    await page.getByRole('searchbox', { name: 'Find a pub' }).fill(pub);
    await page.getByRole('button', { name: `Add ${pub}`, exact: true }).first().click();
    await expect(page.locator('.planStop__name').filter({ hasText: pub })).toBeVisible();
  }
}

async function guestAsksForEmailedLink(page: Page, door: 'header' | 'Lock it in', build = generate): Promise<{ link: string; names: string[] }> {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.context().route(/^https:\/\/([a-z0-9-]+\.)*pubmaxxing\.com\//, route => route.abort());
  await page.context().addInitScript(() => {
    localStorage.setItem('pubmax-tour-v1-done', '1');
    localStorage.setItem('pubmaxx:analytics-consent:v1', 'denied');
  });
  await page.goto('/plan');
  // The next dev badge sits on the More door at this width.
  await page.addStyleTag({ content: 'nextjs-portal { display: none; }' });
  await build(page);
  const names = await page.locator('.planStop__name').allTextContents();
  if (door === 'header') await page.locator('.authUserNav .authCompactTrigger:visible').click();
  else {
    await page.getByRole('button', { name: 'Lock it in', exact: true }).click();
    const more = page.getByRole('button', { name: 'More sign-in options', exact: true });
    await expect(more.or(page.locator('form.authMagicLink')).first()).toBeVisible();
    if (await more.isVisible()) await more.click();
  }
  await expect(page).toHaveURL(/\/login\?/);
  return { link: await askForEmailedLink(page), names };
}

/** The last step opens the Plan with a full page load. Its scripts can arrive long after its URL. */
async function finishNewAccount(page: Page) {
  // The link signs in on one page and asks for the handle on the next, so each page has its own wait.
  await expect(page).toHaveURL(/\/u\/you\?/);
  await claimPublicHandle(page);
  for (const step of ['What should we call you?', "When's your birthday?", "You're in."]) {
    await page.getByRole('dialog', { name: step, exact: true }).getByRole('button', { name: 'Skip', exact: true }).click();
  }
  await page.waitForURL(/\/plan(\?|$)/, { waitUntil: 'load', timeout: 30_000 });
}

for (const door of ['header', 'Lock it in'] as const) {
  test(`a guest Plan is waiting in the new tab that the emailed link from ${door} opens`, { tag: '@disposable-plan-auth' }, async ({ page }) => {
    const { link, names } = await guestAsksForEmailedLink(page, door, door === 'header' ? buildByHand : generate);
    const opened = await page.context().newPage();
    await opened.goto(link);
    await finishNewAccount(opened);
    await expect(opened.locator('.planStop__name')).toHaveText(names);
    await shot(opened, `emailed-${door}-new-tab`);
  });
}

test("another account's emailed link opened on the guest's device never receives the guest Plan", { tag: '@disposable-plan-auth' }, async ({ page, ownClientIp }) => {
  const { names } = await guestAsksForEmailedLink(page, 'header');
  const elsewhere = await page.context().browser()!.newContext({
    baseURL: new URL(page.url()).origin, serviceWorkers: 'block', extraHTTPHeaders: { 'x-real-ip': ownClientIp },
  });
  const other = await elsewhere.newPage();
  await other.goto('/login?from=%2Fplan');
  const link = await askForEmailedLink(other);
  await elsewhere.close();
  const opened = await page.context().newPage();
  await opened.goto(link);
  await opened.getByRole('button', { name: 'Continue', exact: true }).click();
  await finishNewAccount(opened);
  await expect(opened.getByRole('searchbox', { name: 'Find a pub', exact: true })).toBeVisible();
  await shot(opened, 'emailed-other-account-new-tab');
  await expect(opened.locator('.planStop__name')).toHaveCount(0);
  for (const name of names) await expect(opened.locator('body')).not.toContainText(name);
  expect(await opened.evaluate(() => Object.entries(localStorage).filter(([key]) => /plan-(route-draft|intake|email)/.test(key)))).toEqual([]);
});

for (const stage of ['generation', 'creation', 'metadata'] as const) {
  test(`B draft survives A pending ${stage} completion`, { tag: stage === 'generation' ? [] : ['@disposable-plan-auth'] }, async ({ page, ownClientIp }) => {
    const actors = stage === 'generation' ? null : await seedRealBoundaryAccounts(page, false, ownClientIp);
    if (!actors) await seed(page);
    const realHold = stage === 'generation' ? null : holdRealPlanResponse(page, stage, ownClientIp);
    const hold = realHold ?? holdResponse(page, '**/api/plans/generate', 'POST');
    try {
      await page.goto('/plan');
      await signedIn(page, 'A', actors?.accounts);
      await hold.install;
      if (stage === 'generation') {
        await openPlanSuggestions(page);
        await page.locator(QUERY).fill(REQUEST);
        await page.getByRole('button', { name: 'Plan it', exact: true }).click();
      } else {
        await generate(page);
        await expect(page.getByText(`Shown on the invite as @${actors!.accounts.A.handle}`, { exact: true })).toBeVisible();
        await page.getByRole('button', { name: 'Lock it in', exact: true }).click();
      }
      await hold.ready();
      if (actors) await actors.switchToB();
      else await switchRememberedAccount(page, 'A', 'B');
      await openPlanSuggestions(page);
      await page.locator(QUERY).fill('B pending-safe request');
      await expect.poll(() => savedQuery(page)).toBe('B pending-safe request');
      hold.release();
      await hold.done;
      await expect(page).toHaveURL(/\/plan$/);
      await expect(page.locator(QUERY)).toHaveValue('B pending-safe request');
      await expect(page.locator('.planStop')).toHaveCount(0);
      expect(await savedQuery(page)).toBe('B pending-safe request');
      expect(await page.evaluate(() => localStorage.getItem('pubmax:plan-host-name:v1'))).toBeNull();
      await shot(page, `cancel-${stage}-b`);
    } finally {
      hold.release();
      try { await realHold?.dispose(); }
      finally { await actors?.cleanup(); }
    }
  });
}

// The planner opens for everyone. A Plan is kept on this device until its
// Save, which asks for an account and a handle.
test('a stranger gets the planner at the same address, with no account step', async ({ page }) => {
  await seed(page, null);
  await page.goto('/plan?occasion=birthday');
  await expect(planner(page)).toBeVisible();
  await expect(page.locator('form.planComposer')).toHaveCount(1);
  await expect(page.locator('.planAccountGate')).toHaveCount(0);
  await expect(page).toHaveURL(/\/plan\?occasion=birthday$/);
});

test('a stranger still reaches the pub comparison', async ({ page }) => {
  await seed(page, null);
  await page.goto('/plan#compare-pubs');
  await expect(planner(page)).toBeVisible();
  await expect(page.locator('#compare-pubs')).toHaveAttribute('open', '');
  await expect(page.getByRole('heading', { name: 'How the comparison works' })).toBeVisible();
});

// The handle claim waits while a Save is owed, so the Save itself has to open it.
test('a new account with no handle that signs in at Save is sent to choose a handle, with the planner as its return', async ({ page }) => {
  const auth = await seed(page, null);
  let creations = 0;
  page.on('request', request => {
    if (request.url().endsWith('/api/plans') && request.method() === 'POST') creations++;
  });
  await page.goto('/plan');
  await generate(page);
  await expect(page.getByText(GUEST_LINE, { exact: true })).toBeVisible();
  await expect(page.locator('#plan-lock-hint')).toHaveCount(0);
  await page.getByRole('button', { name: 'Lock it in', exact: true }).click();
  await expect(page).toHaveURL(/\/login\?from=%2Fplan%3FresumePlanAction%3D/);
  await signInWithPassword(page, auth, 'A', null);
  await expect(page).toHaveURL(/\/u\/you\?returnTo=%2Fplan$/);
  await expect(page.getByRole('button', { name: 'Claim handle', exact: true })).toBeVisible();
  expect(creations).toBe(0);
  await shot(page, 'no-handle-save-goes-to-handle-claim');
});

test('an account with a handle gets the planner', async ({ page }) => {
  await signInForPlanner(page);
  await page.goto('/plan');
  await expect(page.getByRole('heading', { level: 1, name: 'Plan a pub crawl' })).toBeVisible();
  await expect(page.locator('form.planComposer')).toHaveCount(1);
  await expect(page.locator('.planAccountGate')).toHaveCount(0);
});
