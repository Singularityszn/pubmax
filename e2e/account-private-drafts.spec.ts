import type { Page } from '@playwright/test';
import { expect, test } from './helpers/ownClientIp';
import { ACCOUNTS, AUTH_STORAGE_KEY, DEVICE_ACCOUNTS_KEY, accessJwt, addSessionHint, installAuthDoubles, seedSignedIn, signInWithPassword, switchRememberedAccount } from './helpers/authDoubles';
import { installDeterministicMapBasemap } from './helpers/mapNetworkFixtures';
import { openPlanSuggestions, pickOwnPubs } from './helpers/planDescribeFirst';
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
  // A phone header swaps the account menu for the person's own You link once their handle loads.
  const you = page.locator('.siteNavYouAvatar');
  if (account) await expect(page.getByRole('button', {
    name: `Account options for ${ACCOUNTS[account].name}`, exact: true,
  }).or(you.and(page.locator(`[href="/u/${ACCOUNTS[account].handle}"]`))).filter({ visible: true })).toBeVisible();
  else {
    await expect(page.getByRole('button', { name: /Account options/ })).toHaveCount(0);
    await expect(you).toHaveCount(0);
  }
}

async function setup(page: Page, width = 390, theme = width === 768 ? 'dark' : 'light') {
  await page.setViewportSize({ width, height: 1000 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const auth = await installAuthDoubles(page);
  await seedSignedIn(page, 'A');
  await installDeterministicMapBasemap(page);
  await page.addInitScript(({ accounts, accountsKey, theme }) => {
    if (sessionStorage.getItem('g13-seeded')) return;
    sessionStorage.setItem('g13-seeded', 'yes');
    localStorage.setItem('pubmax_account_owner', accounts.A.id);
    localStorage.setItem('pubmax-theme', theme);
    localStorage.setItem('pubmax-tour-v1-done', '1');
    localStorage.setItem('pubmax_onboarding_dismissed', '1');
    sessionStorage.setItem('pubmax_onboarding_dismissed', '1');
    localStorage.setItem('pubmax:map-first-visit-arrival:v1', 'dismissed');
    localStorage.setItem('pubmax:e2e-defer-shell:v1', 'now');
    localStorage.setItem(accountsKey, JSON.stringify(Object.values(accounts).map(a => ({
      userId: a.id, refreshToken: a.refreshToken, email: a.email, handle: a.handle, lastActiveAt: Date.now(),
    }))));
  }, { accounts: ACCOUNTS, accountsKey: DEVICE_ACCOUNTS_KEY, theme });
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

/** Another tab of the same browser, where the seeded storage is already in place. */
async function openTab(page: Page, width: number) {
  await page.setViewportSize({ width, height: 1000 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const auth = await installAuthDoubles(page);
  await installDeterministicMapBasemap(page);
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

async function openComposer(page: Page, account: 'A' | 'B' | null = 'A', writeStory = true) {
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
  // A signed-out person can type a price only.
  if (account) await form.getByRole('button', { name: 'Add a photo or story' }).click();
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

const PLAN_CLEARED = 'We cleared the plan started here before you signed in.';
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
  // The phone form covers the site bar, so its Sign in is only attached.
  else await expect(page.getByRole('link', { name: 'Sign in', exact: true, includeHidden: true })
    .or(page.getByRole('button', { name: 'Sign in', exact: true, includeHidden: true })).first()).toBeAttached();
  await expect(page.getByRole('heading', { level: 1, name: 'Plan a night' })).toBeVisible();
  await page.waitForLoadState('load');
  await page.evaluate(() => new Promise<void>(resolve => requestIdleCallback(() => resolve())));
  return page.getByRole('textbox', { name: PLAN_FIELD, exact: true }).filter({ visible: true }).first();
}

async function expectNoPlanRequest(page: Page, path: string, account: 'A' | 'B' | null) {
  // With no request to prefill, Plan may open step by step without the describe field.
  const field = await settledPlan(page, path, account);
  if (await field.count()) await expect(field).toHaveValue('');
  await expect(page.locator('body')).not.toContainText(PLAN_REQUEST);
  expect(await page.evaluate(request => [...document.querySelectorAll('input, textarea')]
    .some(input => (input as HTMLInputElement).value.includes(request)), PLAN_REQUEST)).toBe(false);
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

for (const width of [390, 1440]) {
  test(`provider sign-out keeps A's Plan route for A only, whatever a visitor types, and B's sign-in clears it at ${width}px`, async ({ page }) => {
    const auth = await setup(page, width);
    const stops = page.locator('.planStop__name');
    const field = page.getByRole('textbox', { name: PLAN_FIELD, exact: true });
    await settledPlan(page, '/plan', 'A');
    await openPlanSuggestions(page);
    await field.fill('Three pubs in Soho');
    await page.getByRole('button', { name: 'Plan it', exact: true }).click();
    await expect(stops).toHaveCount(3);
    const route = await stops.allTextContents();
    await expect.poll(() => page.evaluate(() => localStorage.getItem('pubmaxx:plan-route-draft:v1'))).not.toBeNull();
    await shot(page, `route-a-${width}`);
    await page.addInitScript(() => {
      const seen = () => { if (document.querySelector('.planStop__name')) document.documentElement.dataset.sawStop = 'yes'; };
      new MutationObserver(seen).observe(document, { childList: true, subtree: true });
    });
    async function expectNothingOfA() {
      await expect(stops).toHaveCount(0);
      for (const name of route) await expect(page.locator('body')).not.toContainText(name);
      await expect(page.locator('body')).not.toContainText('Your draft is back.');
    }
    async function visitorTypes(letter: string) {
      await openPlanSuggestions(page);
      await field.fill(letter);
      await expect.poll(() => page.evaluate(() => sessionStorage.getItem('pubmax:plan-draft:v2'))).toContain(`"conciergeQuery":"${letter}"`);
    }
    // A did not sign in from this tab, so nothing shows that the visitor was A. The visitor's Plan goes, and A's comes back.
    async function expectRouteBack(name: string) {
      await expect(stops).toHaveText(route);
      await expect(page.getByText(PLAN_CLEARED, { exact: true })).toBeVisible();
      await expect(page.getByRole('region', { name: 'Choose a plan', exact: true })).toHaveCount(0);
      if (await field.count()) await expect(field).toHaveValue('');
      await expect(page.getByRole('alert').filter({ hasText: /restored|changed/ })).toHaveCount(0);
      await shot(page, `${name}-${width}`);
    }

    await test.step('a visitor loads Plan, types and loads it again', async () => {
      await signOutForReal(page, auth);
      for (const letter of ['v', 'w']) {
        await settledPlan(page, '/plan', null);
        await expectNothingOfA();
        expect(await page.evaluate(() => document.documentElement.dataset.sawStop)).toBeUndefined();
        await shot(page, `route-signed-out-${width}`);
        await visitorTypes(letter);
      }
      await signInAgain(page, auth, 'A');
      await page.goto('/plan');
      await expectTabOwner(page, 'A');
      await expectRouteBack('route-back-for-a');
    });
    await test.step('the session ends and returns while Plan stays open', async () => {
      await signOutForReal(page, auth);
      await expectNothingOfA();
      await visitorTypes('x');
      await addSessionHint(page, page.url(), 'A');
      await auth.signedInAs('A');
      await provider(page, 'A');
      await expectRouteBack('route-back-open-page');
    });
    await signOutForReal(page, auth);
    await expectNothingOfA();
    await visitorTypes('y');
    await signInAgain(page, auth, 'B');
    await settledPlan(page, '/plan', 'B');
    await expectNothingOfA();
    expect(await page.evaluate(names => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]).split(names[0]!).length, route)).toBe(1);
    await shot(page, `route-b-${width}`);
  });
}

async function planRoute(page: Page, words: string) {
  await openPlanSuggestions(page);
  await page.getByRole('textbox', { name: PLAN_FIELD, exact: true }).fill(words);
  await page.getByRole('button', { name: 'Plan it', exact: true }).click();
  const stops = page.locator('.planStop__name');
  await expect(stops.first()).toBeVisible();
  await expect.poll(() => page.evaluate(() => localStorage.getItem('pubmaxx:plan-route-draft:v1'))).not.toBeNull();
  return stops.allTextContents();
}

for (const width of [390, 1440]) {
  test(`the sheet of a crawl that was built by hand leaves the question in reach when A signs in there at ${width}px`, async ({ page }) => {
    const auth = await setup(page, width);
    const stops = page.locator('.planStop__name');
    const question = page.getByRole('region', { name: 'Choose a plan', exact: true });
    await settledPlan(page, '/plan', 'A');
    const route = await planRoute(page, 'Three pubs in Soho');
    await signOutForReal(page, auth);
    await settledPlan(page, '/plan?build=1', null);
    await (await pickOwnPubs(page)).fill('The Black Cap');
    await page.getByRole('button', { name: 'Add The Black Cap', exact: true }).click();
    await expect.poll(() => page.evaluate(() => sessionStorage.getItem('pubmax:plan-draft:v2'))).toContain('The Black Cap');
    await signInForPlan(page, auth);
    await expect(question).toContainText(`Your older plan starts at ${route[0]}.`);
    await shot(page, `by-hand-question-${width}`);
    await question.getByRole('button', { name: 'Open the older plan', exact: true }).click();
    await expect(question).toHaveCount(0);
    await expect(stops).toHaveText(route);
    await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
  });
}

for (const planner of ['fails', 'answers'] as const) {
  test(`a Pal request that ${planner} during a failed session check never replaces A's Plan`, async ({ page }) => {
    const auth = await setup(page);
    const stops = page.locator('.planStop__name');
    await settledPlan(page, '/plan', 'A');
    const route = await planRoute(page, 'Three pubs in Soho');
    // The browser keeps only the resume cookie, as after its stored session is cleared. No check has answered that the session ended.
    await auth.signedInAs(null);
    await page.context().clearCookies();
    let failing = true;
    await page.route('**/api/auth/session', (r) => {
      if (failing) return r.fulfill({ status: 503, json: {} });
      if (r.request().method() === 'GET') return r.fulfill({ json: { hint: { maskedEmail: 'a***@example.com' } } });
      if (r.request().postDataJSON()?.action !== 'redeem') return r.fallback();
      return r.fulfill({ json: { status: 'restored', session: { access_token: accessJwt(ACCOUNTS.A), refresh_token: ACCOUNTS.A.refreshToken,
        expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, token_type: 'bearer' } } });
    });
    let sent = 0;
    await page.route('**/api/plans/generate', (r) => {
      sent++;
      return failing && planner === 'fails' ? r.fulfill({ status: 503, json: { error: 'unavailable' } }) : r.fallback();
    });
    await page.goto('/plan?query=Three%20pubs%20in%20Clapham');
    await expect.poll(() => sent).toBe(1);
    if (planner === 'answers') await expect(stops).toHaveCount(3);
    const question = page.getByRole('region', { name: 'Choose a plan', exact: true });
    // A visitor would see the same page, so it says nothing of A's Plan yet.
    await expect(question).toHaveCount(0);
    for (const name of route) await expect(page.locator('body')).not.toContainText(name);
    await shot(page, `pal-${planner}-before-recovery`);

    failing = false;
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(question).toContainText(`Your older plan starts at ${route[0]}.`);
    await shot(page, `pal-${planner}-question`);
    await question.getByRole('button', { name: 'Open the older plan', exact: true }).click();
    await expect(stops).toHaveText(route);
    await page.evaluate(() => new Promise<void>(resolve => requestIdleCallback(() => resolve())));
    await expect(stops).toHaveText(route);
    expect(sent).toBe(1);
    await shot(page, `pal-${planner}-older`);
  });
}

for (const door of ['/plan', '/today']) {
  test(`A's newer Plan stays when A signs in from the header on ${door}`, async ({ page }) => {
    const auth = await setup(page);
    const stops = page.locator('.planStop__name');
    const question = page.getByRole('region', { name: 'Choose a plan', exact: true });
    await settledPlan(page, '/plan', 'A');
    const older = await planRoute(page, 'Three pubs in Soho');
    await signOutForReal(page, auth);
    await settledPlan(page, '/plan', null);
    const newer = await planRoute(page, 'Two pubs in Camden');
    expect(newer).not.toEqual(older);
    if (door !== '/plan') await page.goto(door);
    await page.locator('.authUserNav .authCompactTrigger:visible').click();
    await page.getByRole('link', { name: 'More ways to sign in' }).click();
    await signInWithPassword(page, auth, 'A');
    await expect(page).not.toHaveURL(/\/login/);
    await expectTabOwner(page, 'A');
    await page.goto('/plan');
    await expect(stops).toHaveText(newer);
    await expect(question).toHaveCount(1);
    await shot(page, `header-${door.slice(1)}`);
    await question.getByRole('button', { name: 'Keep the newest plan', exact: true }).click();
    await expect(question).toHaveCount(0);
    await expect(stops).toHaveText(newer);
  });
}

// A visitor uses A's browser after A's session ends by itself. A then signs in from another tab.
async function signInFromAnotherTab(page: Page, auth: Awaited<ReturnType<typeof setup>>, width: number) {
  const tab = await page.context().newPage();
  await openTab(tab, width);
  await signInForPlan(tab, auth);
  await expectTabOwner(page, 'A');
  return tab;
}

async function signInForPlan(page: Page, auth: Awaited<ReturnType<typeof setup>>) {
  await page.goto('/login?from=%2Fplan');
  await signInWithPassword(page, auth, 'A');
  await expect(page).toHaveURL(/\/plan$/);
  await expectTabOwner(page, 'A');
}

for (const [width, theme] of [[390, 'light'], [1440, 'dark']] as const) {
  test(`A who signs in from another tab gets A's own Plan, not a visitor's, at ${width}px`, async ({ page }) => {
    const auth = await setup(page, width, theme);
    const stops = page.locator('.planStop__name');
    await settledPlan(page, '/plan', 'A');
    const own = await planRoute(page, 'Three pubs in Soho');
    await signOutForReal(page, auth);
    await settledPlan(page, '/plan', null);
    const visitors = await planRoute(page, 'Two pubs in Camden');
    expect(visitors).not.toEqual(own);
    await shot(page, `visitor-plan-${theme}-${width}`);
    // Nobody has come back, so a reload clears nothing.
    await page.reload();
    await expect(stops).toHaveText(visitors);

    const signInTab = await signInFromAnotherTab(page, auth, width);
    await shot(page, `owner-plan-${theme}-${width}`);
    for (const tab of [page, signInTab]) {
      await expect(tab.locator('.planStop__name')).toHaveText(own);
      await expect(tab.getByRole('region', { name: 'Choose a plan', exact: true })).toHaveCount(0);
      expect(await tab.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]))).not.toContain('Two pubs in Camden');
    }
    await expect(page.getByText(PLAN_CLEARED, { exact: true })).toBeVisible();
  });
}

// The visitor's tab hears of nothing while the browser has it closed. Its stored Plan is still there when it loads again.
for (const [meanwhile, width, theme] of [['signs in, out and in again', 1440, 'light'], ['returns twice', 390, 'dark'], ['signs in after an update of the app', 1440, 'dark']] as const) {
  test(`a visitor's Plan in a discarded tab never reaches A, who ${meanwhile} in another tab`, async ({ page }) => {
    const auth = await setup(page, width, theme);
    await settledPlan(page, '/plan', 'A');
    await signOutForReal(page, auth);
    await settledPlan(page, '/plan', null);
    await planRoute(page, 'Two pubs in Camden');
    if (meanwhile === 'signs in after an update of the app') {
      // The build before the update wrote no `aside` note in the tab's record.
      const noted = await page.evaluate(() => {
        const key = 'pubmax:plan-owner-hold:v1';
        const { aside, ...older } = JSON.parse(sessionStorage.getItem(key)!);
        sessionStorage.setItem(key, JSON.stringify(older));
        return aside;
      });
      expect(noted).toBeTruthy();
    }
    await page.goto('about:blank');

    const other = await page.context().newPage();
    const otherAuth = await openTab(other, width);
    await signInForPlan(other, otherAuth);
    if (meanwhile === 'returns twice') {
      await signOutForReal(other, otherAuth);
      await settledPlan(other, '/plan', null);
      await planRoute(other, 'Three pubs in Soho');
      await signInAgain(other, otherAuth, 'A');
    } else if (meanwhile === 'signs in, out and in again') {
      await other.getByRole('button', { name: /Account options/ }).first().click();
      await other.locator('.authAccountMenu').getByRole('button', { name: `Sign out of @${ACCOUNTS.A.handle}`, exact: true }).click();
      await expect(other.getByRole('button', { name: /Account options/ })).toHaveCount(0);
      await signInAgain(other, otherAuth, 'A');
    }

    await page.goto('/plan');
    await expectTabOwner(page, 'A');
    await expect(page.getByText(PLAN_CLEARED, { exact: true })).toBeVisible();
    await shot(page, `discarded-tab-${theme}-${width}`);
    await expect(page.locator('.planStop__name')).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Choose a plan', exact: true })).toHaveCount(0);
  });
}

// An open form must reset on screen, and a closed one must not come back from storage.
for (const closed of [false, true]) {
  test(`A who signs in from another tab never gets the price in a visitor's ${closed ? 'closed' : 'open'} form`, async ({ page }) => {
    const auth = await setup(page);
    await settledPlan(page, '/plan', 'A');
    await signOutForReal(page, auth);
    const visitors = await openComposer(page, null, false);
    await visitors.getByLabel('What did it cost?').fill('9.99');
    await expect.poll(() => page.evaluate(key => sessionStorage.getItem(key), DRAFT)).toContain('9.99');
    if (closed) await page.goto('/today');

    await signInFromAnotherTab(page, auth, 390);
    if (closed) await openComposer(page, 'A', false);
    const form = page.locator('form.dropComposer').filter({ visible: true });
    await expect(form.getByText('We cleared an unfinished price from this tab to keep it private.', { exact: true })).toBeVisible();
    await expect(form.getByLabel('What did it cost?')).toHaveValue('');
  });
}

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
