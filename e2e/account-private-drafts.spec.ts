import { expect, test, type Page } from '@playwright/test';
import { ACCOUNTS, AUTH_STORAGE_KEY, DEVICE_ACCOUNTS_KEY, accessJwt, addSessionHint, installAuthDoubles, seedSignedIn, switchRememberedAccount } from './helpers/authDoubles';
import { installDeterministicMapBasemap } from './helpers/mapNetworkFixtures';
import type { SpeechRecognitionLike } from '../lib/pintDropSpeech';

type HarnessWindow = typeof window & {
  g13Speech: { stopCount: number; deliver: (text: string) => void };
  g13AuthChannel: BroadcastChannel;
  SpeechRecognition: new () => SpeechRecognitionLike;
};

// G13 is the oracle: a new account must not inherit drafts or skipped missions.
// Only external auth, speech and mission data use doubles. The mounted app owns
// account transitions, rendering, draft persistence and dismissal filtering.
const VENUE = 'venue-16pnwmm';
const DRAFT = `pubmax_pint_drop_draft:${VENUE}`;
const MISSION = 'pubmaxx:price-mission-dismiss:v1';
const PLAN = 'pubmax:ask-plan-draft:v1';
const EVIDENCE = process.env.PUBMAX_TEST_EVIDENCE_DIR;

test.use({ serviceWorkers: 'block' });

async function shot(page: Page, name: string) {
  if (EVIDENCE) await page.screenshot({ path: `${EVIDENCE}/${name}.png`, fullPage: true });
}

async function accountSurface(page: Page, account: 'A' | 'B' | null) {
  if (new URL(page.url()).pathname === '/map' && (page.viewportSize()?.width ?? 0) < 768) return;
  if (account) await expect(page.getByRole('button', {
    name: `Account options for ${ACCOUNTS[account].name}`, exact: true,
  })).toBeVisible();
  else await expect(page.getByRole('button', { name: /Account options/ })).toHaveCount(0);
}

async function setup(page: Page, width = 390) {
  await page.setViewportSize({ width, height: 1000 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const auth = await installAuthDoubles(page);
  await seedSignedIn(page, 'A');
  await installDeterministicMapBasemap(page);
  await page.addInitScript(({ accounts, accountsKey, width }) => {
    if (sessionStorage.getItem('g13-seeded')) return;
    sessionStorage.setItem('g13-seeded', 'yes');
    localStorage.setItem('pubmax_account_owner', accounts.A.id);
    localStorage.setItem('pubmax-theme', width === 768 ? 'dark' : 'light');
    localStorage.setItem('pubmax-tour-v1-done', '1');
    localStorage.setItem('pubmax_onboarding_dismissed', '1');
    sessionStorage.setItem('pubmax_onboarding_dismissed', '1');
    localStorage.setItem('pubmax:map-first-visit-arrival:v1', 'dismissed');
    localStorage.setItem('pubmax:e2e-defer-shell:v1', 'now');
    localStorage.setItem(accountsKey, JSON.stringify(Object.values(accounts).map(a => ({
      userId: a.id, refreshToken: a.refreshToken, email: a.email, handle: a.handle, lastActiveAt: Date.now(),
    }))));
  }, { accounts: ACCOUNTS, accountsKey: DEVICE_ACCOUNTS_KEY, width });
  await page.addInitScript(() => {
    const state: HarnessWindow['g13Speech'] = { stopCount: 0, deliver: () => {} };
    (window as HarnessWindow).g13Speech = state;
    (window as HarnessWindow).SpeechRecognition = class implements SpeechRecognitionLike {
      lang = ''; interimResults = false; continuous = false;
      onresult: SpeechRecognitionLike['onresult'] = null;
      onerror: SpeechRecognitionLike['onerror'] = null;
      onend: SpeechRecognitionLike['onend'] = null;
      start() {
        const callback = this.onresult;
        state.deliver = text => callback?.({ resultIndex: 0, results: [{ 0: { transcript: text }, isFinal: true }] });
      }
      stop() { state.stopCount++; }
    };
  });
  await page.route('**/api/price-missions**', route => route.fulfill({ json: {
    status: 'ready', mission: { venueId: new URL(route.request().url()).searchParams.get('venueId') ?? VENUE,
      reason: 'stale', drinkCategory: 'beer' },
  } }));
  await page.route('**/api/price-submit**', route => {
    if (route.request().method() !== 'GET') return route.abort();
    return route.fulfill({ json: { prices: [], signals: [] } });
  });
  return auth;
}

test('an unverified pub sheet offers B the mission that A dismissed without remounting the sheet', async ({ page }) => {
  await setup(page, 1440);
  await page.goto('/map?sel=venue-uk-n352930271&at=51.5003,-0.0842');
  await accountSurface(page, 'A');
  const sheet = page.locator('.unverifiedPub').filter({ visible: true });
  await expect(sheet.locator('.unverifiedPubName')).toHaveText('The Leather Exchange');
  const mounted = await sheet.elementHandle();
  const slot = sheet.locator('.pemSlot');
  await expect(slot).toBeVisible();
  await slot.getByRole('button', { name: 'Not now', exact: true }).click();
  await expect(slot).toHaveCount(0);
  await shot(page, 'base-pub-a-dismissed');
  await switchRememberedAccount(page, 'A', 'B');
  if (await page.locator('.authAccountMenu').isVisible()) await page.keyboard.press('Escape');
  expect(await mounted!.evaluate(element => element.isConnected)).toBe(true);
  expect(await page.evaluate(key => sessionStorage.getItem(key), MISSION)).toBeNull();
  await expect(slot).toBeVisible();
  await expect(slot).toContainText('The Leather Exchange');
  await shot(page, 'base-pub-b-mission-returned');
});

async function provider(page: Page, account: 'A' | 'B' | null, event?: string) {
  const user = account ? ACCOUNTS[account] : null;
  await page.evaluate(({ key, user, jwt, event }) => {
    const session = user ? { access_token: jwt, refresh_token: user.refreshToken,
      expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, token_type: 'bearer',
      user: { id: user.id, email: user.email, aud: 'authenticated', role: 'authenticated',
        app_metadata: {}, user_metadata: { full_name: user.name } },
    } : null;
    if (session) localStorage.setItem(key, JSON.stringify(session));
    else localStorage.removeItem(key);
    const channel = new BroadcastChannel(key);
    channel.postMessage({ event: event ?? (session ? 'SIGNED_IN' : 'SIGNED_OUT'), session });
    (window as HarnessWindow).g13AuthChannel = channel;
  }, { key: AUTH_STORAGE_KEY, user, jwt: user ? accessJwt(user) : null, event });
  await accountSurface(page, account);
}

async function seedOtherPrivateArtifacts(page: Page) {
  await page.evaluate(({ draft, plan }) => {
    sessionStorage.setItem(`${draft}-other`, JSON.stringify({ version: 2, form: { note: 'A other venue secret' } }));
    sessionStorage.setItem(plan, JSON.stringify({ query: 'A private Plan request', stopIds: ['venue-16pnwmm'],
      stopNames: ['Prospect of Whitby'], createdAt: new Date().toISOString(), origin: 'pal' }));
    sessionStorage.setItem('g13-unrelated', 'keep');
    sessionStorage.setItem('pubmax_pint_drop_draftish:keep', 'keep');
  }, { draft: DRAFT, plan: PLAN });
}

async function openComposer(page: Page, account: 'A' | 'B' = 'A', writeStory = true) {
  await page.goto(`/map?sel=${VENUE}`);
  await accountSurface(page, account);
  const inspector = page.locator('.venueInspector').filter({ visible: true });
  const expand = page.getByRole('button', { name: 'Expand sheet', exact: true });
  if (!(await inspector.isVisible()) && await expand.isVisible()) await expand.click();
  await expect(inspector).toBeVisible();
  await inspector.getByRole('tab', { name: 'Prices', exact: true }).click();
  // The phone hero repeats the Prices tab's door without the pub's name.
  await inspector.getByRole('button', { name: /^Log what you paid at / }).click();
  const form = inspector.locator('form.dropComposer');
  await expect(form).toBeVisible();
  await form.getByRole('button', { name: 'Add a photo or story' }).click();
  if (writeStory) {
    await form.getByRole('textbox', { name: 'Story', exact: true }).fill('A private typed story');
    await expect.poll(() => page.evaluate(key => JSON.parse(sessionStorage.getItem(key)!).form.note, DRAFT)).toBe('A private typed story');
  }
  return form;
}

// A provider sign-out keeps the owner's Plan for a return (nativeAuthProvider.test.tsx);
// the next account's sign-in clears it.
async function assertPrivateArtifactsGone(page: Page, ownerPlanKept = false) {
  await expect.poll(() => page.evaluate(({ draft, plan, mission }) => ({
    draft: sessionStorage.getItem(draft), other: sessionStorage.getItem(`${draft}-other`),
    plan: sessionStorage.getItem(plan) === null ? null : 'kept', mission: sessionStorage.getItem(mission),
  }), { draft: DRAFT, plan: PLAN, mission: MISSION })).toEqual({ draft: null, other: null, plan: ownerPlanKept ? 'kept' : null, mission: null });
  expect(await page.evaluate(() => [sessionStorage.getItem('g13-unrelated'), sessionStorage.getItem('pubmax_pint_drop_draftish:keep')])).toEqual(['keep', 'keep']);
}

for (const [departure, width] of [['provider sign-out', 390], ['provider sign-out', 768], ['switch', 1440], ['explicit sign-out', 1440]] as const) {
  test(`${departure}: open typed story and late dictation cannot revive A drafts at ${width}px`, async ({ page }) => {
    await setup(page, width);
    const form = await openComposer(page);
    await seedOtherPrivateArtifacts(page);
    await page.evaluate(key => sessionStorage.setItem(key, '["old-mission"]'), MISSION);
    await form.getByRole('button', { name: 'Add note by voice' }).click();
    await page.evaluate(() => (window as HarnessWindow).g13Speech.deliver('A dictated secret'));
    await expect(form.getByRole('textbox', { name: 'Story', exact: true })).toHaveValue('A private typed story A dictated secret');
    await shot(page, `${width}-${departure}-a-story`);
    if (departure === 'switch') await switchRememberedAccount(page, 'A', 'B');
    else if (departure === 'provider sign-out') await provider(page, null);
    else {
      await page.getByRole('button', { name: /Account options/ }).first().click();
      await page.locator('.authAccountMenu').getByRole('button', { name: `Sign out of @${ACCOUNTS.A.handle}`, exact: true }).click();
      await expect(page.getByRole('button', { name: `Account options for ${ACCOUNTS.A.name}`, exact: true })).toHaveCount(0);
    }
    await page.evaluate(() => (window as HarnessWindow).g13Speech.deliver('LATE A SECRET'));
    await expect.poll(() => page.evaluate(() => (window as HarnessWindow).g13Speech.stopCount)).toBe(1);
    await assertPrivateArtifactsGone(page, departure === 'provider sign-out');
    if (departure === 'provider sign-out') {
      await provider(page, 'B');
      await assertPrivateArtifactsGone(page);
    }
    await accountSurface(page, 'B');
    const menu = page.locator('.authAccountMenu');
    if (await menu.isVisible()) await page.keyboard.press('Escape');
    const newForm = page.locator('form.dropComposer').filter({ visible: true });
    await expect(newForm).toBeVisible();
    const extras = newForm.getByRole('button', { name: 'Add a photo or story' });
    if (await extras.isVisible()) await extras.click();
    const story = newForm.getByRole('textbox', { name: 'Story', exact: true });
    await expect(story).toHaveValue('');
    await story.fill('B own story');
    await expect.poll(() => page.evaluate(key => JSON.parse(sessionStorage.getItem(key)!).form.note, DRAFT)).toBe('B own story');
    await shot(page, `${width}-${departure}-b-story`);
  });
}

const PLAN_REQUEST = 'A private Plan request';
const PLAN_FIELD = 'Where, how many, what budget';
const PLAN_DOORS = ['/plan', '/plan?describe=1'];

// A real sign-out: the doubles stop signing A in on each document, and the read cookie goes.
async function signOutForReal(page: Page, auth: Awaited<ReturnType<typeof setup>>) {
  await provider(page, null);
  await auth.signedInAs(null);
  await page.context().clearCookies();
}

async function signInAgain(page: Page, auth: Awaited<ReturnType<typeof setup>>, account: 'A' | 'B') {
  await addSessionHint(page, page.url(), account);
  await auth.signedInAs(account);
  await page.goto('/today');
  await expectTabOwner(page, account);
}

// The phone header can hide Account options, so the tab's owner stamp is the signed-in signal.
async function expectTabOwner(page: Page, account: 'A' | 'B') {
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('pubmax:tab-account-owner:v1'))).toBe(ACCOUNTS[account].id);
}

// Plan is read once the header knows who is here and the page has gone idle,
// so a prefill that runs after hydration has already happened.
async function settledPlan(page: Page, path: string, account: 'A' | 'B' | null) {
  await page.goto(path);
  if (account) await expectTabOwner(page, account);
  else await expect(page.getByRole('link', { name: 'Sign in', exact: true })
    .or(page.getByRole('button', { name: 'Sign in', exact: true })).first()).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'Plan a pub crawl' })).toBeVisible();
  await page.waitForLoadState('load');
  await page.evaluate(() => new Promise<void>(resolve => requestIdleCallback(() => resolve())));
  return page.getByRole('textbox', { name: PLAN_FIELD, exact: true }).filter({ visible: true }).first();
}

async function expectNoPlanRequest(page: Page, path: string, account: 'A' | 'B' | null, requests = [PLAN_REQUEST]) {
  // With no request to prefill, Plan may open step by step without the describe field.
  const field = await settledPlan(page, path, account);
  if (await field.count()) await expect(field).toHaveValue('');
  for (const request of requests) {
    await expect(page.locator('body')).not.toContainText(request);
    expect(await page.evaluate(request => [...document.querySelectorAll('input, textarea')]
      .some(input => (input as HTMLInputElement).value.includes(request)), request)).toBe(false);
  }
}

for (const width of [390, 1440]) {
  test(`provider sign-out keeps A's Plan request for A only, and B's sign-in clears it at ${width}px`, async ({ page }) => {
    const auth = await setup(page, width);
    await page.goto('/pal');
    const owners = () => page.evaluate(() => ({
      tab: sessionStorage.getItem('pubmax:tab-account-owner:v1'), device: localStorage.getItem('pubmax_account_owner'),
    }));
    await expect.poll(owners).toEqual({ tab: ACCOUNTS.A.id, device: ACCOUNTS.A.id });
    await seedOtherPrivateArtifacts(page);
    await signOutForReal(page, auth);
    await assertPrivateArtifactsGone(page, true);
    expect(await owners()).toEqual({ tab: ACCOUNTS.A.id, device: ACCOUNTS.A.id });
    // Nobody is signed in, so Plan opens empty and the request waits for A.
    for (const path of PLAN_DOORS) await expectNoPlanRequest(page, path, null);
    await shot(page, `signed-out-plan-empty-${width}`);
    await assertPrivateArtifactsGone(page, true);
    await signInAgain(page, auth, 'A');
    await expect(await settledPlan(page, '/plan?describe=1', 'A')).toHaveValue(PLAN_REQUEST);
    await shot(page, `owner-plan-request-back-${width}`);
    await seedOtherPrivateArtifacts(page);
    await signOutForReal(page, auth);
    await signInAgain(page, auth, 'B');
    await assertPrivateArtifactsGone(page);
    await expect.poll(owners).toEqual({ tab: ACCOUNTS.B.id, device: ACCOUNTS.B.id });
    for (const path of PLAN_DOORS) await expectNoPlanRequest(page, path, 'B');
  });
}

const GUEST_REQUEST = 'Guest crawl in Clapham for 4, not pricey';
// Plan keeps a drafted crawl of three or more stops (lib/palPlanHandoff.ts).
const GUEST_STOPS = [
  { venueId: 'venue-ywzy0i', name: 'The Phoenix' },
  { venueId: 'venue-l5qye7', name: 'The Bread & Roses' },
  { venueId: 'venue-e7wfn7', name: 'The Coach & Horses' },
];
// A's device-wide data. A guest's Plan request in A's tab releases only the tab's Plan set.
const A_DEVICE_DATA = {
  'pubmax:optimistic-spill-posts:v1': '[{"id":"pending-a"}]',
  'pubmax:pal-quest-stamps:v1': '["stamp-a"]',
  pubmax_pub_pal_v1: '{"name":"A saved Pal"}',
  pubmax_handle: ACCOUNTS.A.handle,
};

// A's own crawl, made through the same door while A is signed in.
const A_REQUEST = 'A crawl in Borough for 3, not pricey';
const A_STOPS = [
  { venueId: 'venue-133uf6h', name: 'Katzenjammers' },
  { venueId: 'venue-1ywc2og', name: "The Old King's Head" },
  { venueId: 'venue-fpmfjs', name: 'The Rake' },
];

// Only the map's answer is faked. The pill, the request writer and Plan are the product.
async function askTheMap(page: Page, request: string, stops: typeof GUEST_STOPS, signedOut = false) {
  await page.unroute('**/api/ask');
  await page.route('**/api/ask', route => route.fulfill({ json: {
    answer: `Proposed crawl: ${stops.map(stop => stop.name).join(' → ')}.`,
    cards: [],
    proposals: [{ id: 'plan:map', kind: 'draft_plan', label: 'Plan this crawl', query: request,
      stopIds: stops.map(stop => stop.venueId), stopNames: stops.map(stop => stop.name) }],
    status: 'ready',
  } }));
  await page.goto('/map');
  if (signedOut) await expect(page.getByRole('link', { name: 'Sign in', exact: true })
    .or(page.getByRole('button', { name: 'Sign in', exact: true })).first()).toBeVisible();
  // The pill waits behind the one-banner cascade (components/map/mapBannerStaging.css).
  // Which banners show depends on timing, so only a visible one is closed.
  const pill = page.getByRole('button', { name: 'Ask the map', exact: true });
  await expect(async () => {
    for (const name of ['Dismiss city suggestion', 'Dismiss city status', 'Dismiss Pins']) {
      const banner = page.getByRole('button', { name, exact: true });
      if (await banner.isVisible()) await banner.click();
    }
    await expect(pill).toBeVisible({ timeout: 1_000 });
  }).toPass();
  await pill.click();
  const panel = page.getByRole('dialog', { name: 'Ask the map about a pub' });
  await panel.getByRole('textbox', { name: PLAN_FIELD, exact: true }).fill(request);
  await panel.getByRole('button', { name: 'Ask', exact: true }).click();
  await panel.getByRole('button', { name: 'Plan this crawl', exact: true }).click();
  await expect(page).toHaveURL(/\/plan\?city=/);
}

async function askTheMapSignedOut(page: Page) {
  await askTheMap(page, GUEST_REQUEST, GUEST_STOPS, true);
}

async function planIt(page: Page, stops: typeof GUEST_STOPS) {
  await page.getByRole('button', { name: 'Plan it', exact: true }).click();
  const list = page.getByRole('list', { name: 'Stops, in walking order' });
  for (const stop of stops) await expect(list).toContainText(stop.name);
}

async function guestRequestInATab(page: Page) {
  const auth = await setup(page, 1440);
  await page.goto('/pal');
  await expectTabOwner(page, 'A');
  await page.evaluate(data => { for (const [key, value] of Object.entries(data)) localStorage.setItem(key, value); }, A_DEVICE_DATA);
  await seedOtherPrivateArtifacts(page);
  await signOutForReal(page, auth);
  await askTheMapSignedOut(page);
  await expect(page.getByRole('textbox', { name: PLAN_FIELD, exact: true }).filter({ visible: true }).first()).toHaveValue(GUEST_REQUEST);
  await expect(page.locator('body')).not.toContainText(PLAN_REQUEST);
  await expectADeviceDataKept(page);
  return auth;
}

async function expectADeviceDataKept(page: Page) {
  expect(await page.evaluate(keys => Object.fromEntries(keys.map(key => [key, localStorage.getItem(key)])),
    [...Object.keys(A_DEVICE_DATA), 'pubmax_account_owner'])).toEqual({ ...A_DEVICE_DATA, pubmax_account_owner: ACCOUNTS.A.id });
}

test('a guest request from Ask the map in A\'s tab opens Plan with its own pubs, and A\'s plain sign-in drops the guest\'s route at 1440px', async ({ page }) => {
  const auth = await guestRequestInATab(page);
  await planIt(page, GUEST_STOPS);
  await expectADeviceDataKept(page);
  await shot(page, 'guest-map-request-plan-1440');
  // A signs in without Plan's sign-in: the guest's route goes with the guest's request.
  await signInAgain(page, auth, 'A');
  await expectNoPlanRequest(page, '/plan', 'A', [PLAN_REQUEST, GUEST_REQUEST, ...GUEST_STOPS.map(stop => stop.name)]);
  await expect(page.locator('body')).not.toContainText('could not be restored');
  await expect(page.locator('body')).not.toContainText('Carried over');
  await expectADeviceDataKept(page);
  await shot(page, 'guest-route-dropped-for-a-1440');
});

test('A\'s route survives a guest landing on Plan in A\'s tab, and the guest never sees it, at 1440px', async ({ page }) => {
  const auth = await setup(page, 1440);
  await page.goto('/pal');
  await expectTabOwner(page, 'A');
  await askTheMap(page, A_REQUEST, A_STOPS);
  await planIt(page, A_STOPS);
  await signOutForReal(page, auth);
  await askTheMapSignedOut(page);
  await expect(page.getByRole('textbox', { name: PLAN_FIELD, exact: true }).filter({ visible: true }).first()).toHaveValue(GUEST_REQUEST);
  await page.evaluate(() => new Promise<void>(resolve => requestIdleCallback(() => resolve())));
  for (const stop of A_STOPS) await expect(page.locator('body')).not.toContainText(stop.name);
  await shot(page, 'guest-does-not-see-a-route-1440');
  await signInAgain(page, auth, 'A');
  await page.goto('/plan');
  await expectTabOwner(page, 'A');
  const list = page.getByRole('list', { name: 'Stops, in walking order' });
  for (const stop of A_STOPS) await expect(list).toContainText(stop.name);
  for (const stop of GUEST_STOPS) await expect(page.locator('body')).not.toContainText(stop.name);
  await shot(page, 'a-route-kept-after-guest-1440');
});

test('a second signed-out tab that only views Plan cannot give A the guest\'s route at 1440px', async ({ page }) => {
  const auth = await guestRequestInATab(page);
  await planIt(page, GUEST_STOPS);
  const second = await page.context().newPage();
  await installAuthDoubles(second);
  await second.goto('/plan');
  await expect(second.getByRole('heading', { level: 1, name: 'Plan a pub crawl' })).toBeVisible();
  await second.evaluate(() => new Promise<void>(resolve => requestIdleCallback(() => resolve())));
  for (const stop of GUEST_STOPS) await expect(second.locator('body')).not.toContainText(stop.name);
  await second.close();
  await signInAgain(page, auth, 'A');
  await expectNoPlanRequest(page, '/plan', 'A', [PLAN_REQUEST, GUEST_REQUEST, ...GUEST_STOPS.map(stop => stop.name)]);
  await expect(page.locator('body')).not.toContainText('Carried over');
  await expect(page.locator('body')).not.toContainText('could not be restored');
});

test('after a guest request in A\'s tab, A without the Plan sign-in and B get neither request at 1440px', async ({ page }) => {
  const auth = await guestRequestInATab(page);
  await signInAgain(page, auth, 'A');
  await expectNoPlanRequest(page, '/plan?describe=1', 'A', [PLAN_REQUEST, GUEST_REQUEST]);
  await expectADeviceDataKept(page);
  await signOutForReal(page, auth);
  await signInAgain(page, auth, 'B');
  for (const path of PLAN_DOORS) await expectNoPlanRequest(page, path, 'B', [PLAN_REQUEST, GUEST_REQUEST]);
});

test('same-account refresh preserves the open story, Plan handoff and skipped mission', async ({ page }) => {
  await setup(page);
  const form = await openComposer(page);
  await seedOtherPrivateArtifacts(page);
  await page.evaluate(key => sessionStorage.setItem(key, '["old-mission"]'), MISSION);
  const before = await page.evaluate(() => ({ ...sessionStorage }));
  await provider(page, 'A', 'TOKEN_REFRESHED');
  await expect(form.getByRole('textbox', { name: 'Story', exact: true })).toHaveValue('A private typed story');
  // A refreshed token may add its own push bookkeeping; nothing held may change.
  expect(await page.evaluate(() => ({ ...sessionStorage }))).toMatchObject(before);
  await shot(page, 'same-account-preserves-story');
});

test('B sign-in after an expired-session reload clears A persisted drafts before opening the composer', async ({ page }) => {
  const auth = await setup(page);
  await openComposer(page);
  await seedOtherPrivateArtifacts(page);
  await page.evaluate(key => sessionStorage.setItem(key, '["old-mission"]'), MISSION);
  await auth.signedInAs(null);
  await page.goto('/today');
  await expect(page.getByRole('link', { name: 'Sign in', exact: true }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: /Account options/ })).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('pubmax_account_owner'))).toBe(ACCOUNTS.A.id);
  expect(await page.evaluate(key => sessionStorage.getItem(key), DRAFT)).not.toBeNull();
  await page.getByRole('link', { name: 'Sign in', exact: true }).first().click();
  await expect(page).toHaveURL(/\/login/);
  // An in-app link opens sign-in as a sheet over the page (app/@modal/(.)login).
  const signIn = page.getByRole('dialog', { name: 'Sign in or join', exact: true });
  await signIn.getByRole('textbox', { name: 'Continue with email', exact: true }).fill(ACCOUNTS.B.email);
  await provider(page, 'B');
  await assertPrivateArtifactsGone(page);
  await auth.signedInAs('B');
  const form = await openComposer(page, 'B', false);
  await expect(form.getByRole('textbox', { name: 'Story', exact: true })).toHaveValue('');
  await shot(page, 'reload-recovery-b-clean');
});

for (const departure of ['switch', 'provider sign-out', 'explicit sign-out'] as const) {
  test(`${departure}: a mounted skipped price mission returns for B on the same venue`, async ({ page }) => {
    await setup(page, 1440);
    await page.goto(`/map?sel=${VENUE}`);
    await expect(page.getByRole('button', { name: `Account options for ${ACCOUNTS.A.name}`, exact: true })).toBeVisible();
    const inspector = page.locator('.venueInspector').filter({ visible: true });
    const expand = page.getByRole('button', { name: 'Expand sheet', exact: true });
    if (!(await inspector.isVisible()) && await expand.isVisible()) await expand.click();
    await expect(inspector).toBeVisible();
    const slot = inspector.locator('.pemSlot').filter({ visible: true });
    await expect(slot).toBeVisible();
    await slot.getByRole('button', { name: 'Not now', exact: true }).click();
    await expect(slot).toHaveCount(0);
    expect(await page.evaluate(key => sessionStorage.getItem(key), MISSION)).not.toBeNull();
    await shot(page, `mission-${departure}-a-dismissed`);
    if (departure === 'switch') await switchRememberedAccount(page, 'A', 'B');
    else if (departure === 'provider sign-out') { await provider(page, null); await provider(page, 'B'); }
    else {
      await page.getByRole('button', { name: /Account options/ }).first().click();
      await page.locator('.authAccountMenu').getByRole('button', { name: `Sign out of @${ACCOUNTS.A.handle}`, exact: true }).click();
    }
    const menu = page.locator('.authAccountMenu');
    if (await menu.isVisible()) await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: `Account options for ${ACCOUNTS.B.name}`, exact: true })).toBeVisible();
    expect(await page.evaluate(key => sessionStorage.getItem(key), MISSION)).toBeNull();
    await expect(slot).toBeVisible();
    await expect(slot).toContainText('Prospect of Whitby');
    await shot(page, `mission-${departure}-b-returned`);
  });
}
