import { type Page } from '@playwright/test';
import { test, expect } from './helpers/ownClientIp';
import { completeRealPlanHostOnboarding, seedRealPlanHost } from './helpers/realPlanAuth';
import { DEFAULT_PAL_DRAFT } from '../lib/pubPal';
import type { PlanState } from '../lib/plan';
import { ACCOUNTS, AUTH_STORAGE_KEY, DEVICE_ACCOUNTS_KEY, installAuthDoubles, seedSignedIn } from './helpers/authDoubles';
import { installDeterministicMapBasemap } from './helpers/mapNetworkFixtures';
import { createPlanIntakeDraft } from '../lib/planIntake';
import { describeFirstQuery, openPlanSuggestions } from './helpers/planDescribeFirst';

test.describe.configure({ timeout: 120_000 });

const PLAN_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const STOPS = ['venue-1ufn31x', 'venue-1t8siin', 'venue-xiesdn'];
const EVIDENCE = process.env.PUBMAX_TEST_EVIDENCE_DIR;
const pal = {
  ...DEFAULT_PAL_DRAFT, id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', ownerId: ACCOUNTS.A.id,
  name: 'Ripley', muted: false, hidden: false,
  proposalPreferences: {}, masteryPoints: 0, createdAt: '2026-10-04T12:00:00.000Z', updatedAt: '2026-10-04T12:00:00.000Z',
};
async function seed(page: Page) {
  await installAuthDoubles(page);
  await seedSignedIn(page, 'A');
  await page.addInitScript(({ pal, accounts, accountsKey }) => {
    if (sessionStorage.getItem('pal-privacy-seeded')) return;
    sessionStorage.setItem('pal-privacy-seeded', '1');
    localStorage.setItem('pubmax_account_owner', pal.ownerId);
    localStorage.setItem('pubmax_pub_pal_v1', JSON.stringify(pal));
    localStorage.setItem('pubmax:map-first-visit-arrival:v1', 'dismissed');
    localStorage.setItem('pubmax-tour-v1-done', '1');
    localStorage.setItem('pubmax_onboarding_dismissed', '1');
    localStorage.setItem('pubmax-theme', 'light');
    localStorage.setItem('pubmax:e2e-defer-shell:v1', 'now');
    localStorage.setItem(accountsKey, JSON.stringify(Object.values(accounts).map(account => ({userId:account.id,refreshToken:account.refreshToken,email:account.email,handle:account.handle,lastActiveAt:Date.now()}))));
  }, {pal, accounts: ACCOUNTS, accountsKey: DEVICE_ACCOUNTS_KEY});  // The map pill waits for the server's age rule; a test's own stub, added later, wins.
  await page.route('**/api/pub-pal', route => route.request().method()==='GET'
    ? route.fulfill({json:{pal}})
    : route.fallback());
}
async function switchToB(page: Page) {
  await page.getByRole('button', {name:/Account options/}).first().click();
  const menu=page.locator('.authAccountMenu');
  await menu.getByRole('button',{name:'Switch account',exact:true}).click();
  await menu.locator('.authSwitcherRow').filter({has:page.getByText('@'+ACCOUNTS.B.handle,{exact:true})}).click();
  await expect(page.getByRole('button',{name:'Account options for '+ACCOUNTS.B.name,exact:true})).toBeVisible();
  // Keep subsequent document navigations on the account selected through the UI.
  await page.evaluate(() => localStorage.setItem('__e2e_signed_in_account', 'B'));
}
// A blank Plan keeps its describe field behind More options, "Describe your night".
async function openPlanDescribe(page: Page) {
  await openPlanSuggestions(page);
  return describeFirstQuery(page);
}
// An in-app Pal link opens Pal as a sheet over the screen (#3935). Its own link loads the full Pal page.
async function openPalPage(page: Page) {
  await page.locator('a[href="/pal"]').first().click();
  const sheet = page.getByRole('dialog', {name:'Pub Pal', exact:true});
  await sheet.getByRole('link', {name:"Your Pal's look and memory", exact:true}).click();
  await expect(page).toHaveURL(/\/pal$/);
}
async function shot(page: Page, name: string) {
  if (EVIDENCE) {
    await expect(page.locator(".mapLoading")).toBeHidden({timeout:60_000});
    await page.screenshot({path:`${EVIDENCE}/${name}.png`});
  }
}

test('account B opens Plan without account A\'s saved request or accessibility answers', async ({ page }) => {
  await seed(page);
  await page.goto('/plan');
  await expect(page.getByRole('button',{name:'Account options for '+ACCOUNTS.A.name,exact:true})).toBeVisible();
  const query = await openPlanDescribe(page);
  await query.fill('A private outing in Soho');
  await expect.poll(() => page.evaluate(() => {
    const raw = sessionStorage.getItem('pubmax:plan-draft:v2');
    return raw ? JSON.parse(raw).draft.conciergeQuery : null;
  })).toBe('A private outing in Soho');
  const intake = createPlanIntakeDraft({kind:'patch',id:'soho'});
  intake.answers.accessibilityNeeds = ['step-free'];
  await page.evaluate(({intake, stops}) => {
    const now = new Date().toISOString();
    // Additional private persisted inputs use the approved account-clearing
    // contract. The query itself was entered and saved by the real form.
    localStorage.setItem('pubmax:plan-intake:v1',JSON.stringify({
      storageVersion:1,savedAt:now,expiresAt:new Date(Date.now()+86400000).toISOString(),draft:intake,
    }));
    for (const key of ['pubmaxx:plan-route-draft:v1','pubmax:plan-route-draft:v2']) {
      localStorage.setItem(key,JSON.stringify({stops:stops.map(venueId=>({venueId,venueName:venueId}))}));
    }
  }, {intake,stops:STOPS});
  await expect(query).toHaveValue('A private outing in Soho');
  await shot(page, 'plan-private-account-a');
  await page.goto('/pal/chat');
  await switchToB(page);
  for (const key of ['pubmaxx:plan-draft:v1','pubmax:plan-draft:v2']) {
    expect(await page.evaluate(key => sessionStorage.getItem(key),key)).toBeNull();
  }
  for (const key of ['pubmaxx:plan-route-draft:v1','pubmax:plan-route-draft:v2','pubmax:plan-intake:v1']) {
    expect(await page.evaluate(key => localStorage.getItem(key),key)).toBeNull();
  }
  await page.goto('/plan');
  await expect(page.getByRole('button',{name:'Account options for '+ACCOUNTS.B.name,exact:true})).toBeVisible();
  await expect(await openPlanDescribe(page)).toHaveValue('');
  await expect(page.getByRole('button',{name:/Step.free/i,pressed:true})).toHaveCount(0);
  await shot(page, 'plan-private-account-b');
});

// #2539: the test above leaves /plan before the switch. This one keeps the form
// mounted, where A's request lived on in React state and B's edit saved it again.
test('a mounted Plan form drops account A\'s request when B takes over', async ({ page }) => {
  await seed(page);
  await page.goto('/plan');
  await expect(page.getByRole('button',{name:'Account options for '+ACCOUNTS.A.name,exact:true})).toBeVisible();
  const query = await openPlanDescribe(page);
  const savedRequest = () => page.evaluate(() => {
    const raw = sessionStorage.getItem('pubmax:plan-draft:v2');
    return raw ? JSON.parse(raw).draft.conciergeQuery : null;
  });
  await query.fill('A private outing in Soho');
  await expect.poll(savedRequest).toBe('A private outing in Soho');
  await shot(page, 'plan-mounted-account-a');
  await switchToB(page);
  await shot(page, 'plan-mounted-switched-to-b');
  expect(await savedRequest()).toBeNull();
  // The mounted composer starts again as B's blank builder.
  const bQuery = await openPlanDescribe(page);
  await expect(bQuery).toHaveValue('');
  await bQuery.fill('Two pubs near Borough');
  await expect.poll(savedRequest).toBe('Two pubs near Borough');
  const stored = await page.evaluate(() => JSON.stringify({...sessionStorage})+JSON.stringify({...localStorage}));
  expect(stored).not.toContain('A private outing in Soho');
  await shot(page, 'plan-mounted-account-b');
});

// F12 is the oracle: personal shortcuts and portraits belong to the live account.
// These checks reject a retained marker, a detached callable action, and a stale chat portrait.
test('provider sign-out retires the open map marker while retaining the owner stamp', async ({ page }) => {
  await seed(page);
  await page.emulateMedia({reducedMotion:'reduce'});
  await installDeterministicMapBasemap(page);
  await page.route(`**/api/plans/${PLAN_ID}`, route => route.fulfill({json:{stops:STOPS.map((venueId,position)=>({venueId,venueName:venueId,position}))}}));
  await page.route(`**/api/plans/${PLAN_ID}/pals`, route => route.fulfill({json:{visibility:'member',pals:[]}}));
  await page.addInitScript(({planId, ownerId}) => localStorage.setItem('pubmax_active_plan',JSON.stringify({version:1,ownerId,id:planId,startTime:new Date(Date.now()-3600000).toISOString(),stopIndex:0})),{planId:PLAN_ID,ownerId:ACCOUNTS.A.id});
  await page.goto('/map');
  const marker = page.locator('.palMapMarker:not([data-pal-crew])');
  await expect(marker).toHaveAttribute('role','button',{timeout:60000});
  const oldMarker = await marker.elementHandle();
  const canvas = await page.locator('.maplibregl-canvas').elementHandle();
  await expect(page.locator('.palSummon')).toContainText('Ripley');
  await shot(page,'provider-before');
  await page.evaluate(key => {
    localStorage.removeItem(key);
    const channel = new BroadcastChannel(key);
    channel.postMessage({event:'SIGNED_OUT',session:null});
    setTimeout(()=>channel.close(),100);
  },AUTH_STORAGE_KEY);
  await expect(marker).toHaveCount(0);
  expect(await page.evaluate(()=>localStorage.getItem('pubmax_account_owner'))).toBe(ACCOUNTS.A.id);
  expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('pubmax_pub_pal_v1')!).name)).toBe('Ripley');
  // The signed-out sign-in chip may share the berth; no personal pill remains.
  await expect(page.locator('.palSummon:not(.palSummonSignIn)')).toHaveCount(0);
  expect(await oldMarker!.evaluate(el=>el.isConnected)).toBe(false);
  const url = page.url();
  await oldMarker!.evaluate(el=>{(el as HTMLElement).click();el.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));});
  await expect(page).toHaveURL(url);
  expect(await canvas!.evaluate(el=>el.isConnected)).toBe(true);
  await shot(page,'provider-after');
});

// The real Plan seat belongs to A even when B takes over the same browser.
test('a mounted private recap postcard retires on an account switch', { tag: '@disposable-plan-auth' }, async ({ page, browser, baseURL, ownClientIp }) => {
  const otherContext=await browser.newContext({baseURL,serviceWorkers:'block',extraHTTPHeaders:{'x-real-ip':ownClientIp}});
  const hosts: Awaited<ReturnType<typeof seedRealPlanHost>>[]=[];
  try {
    const storageKey=`sb-${new URL(process.env.PW_DISPOSABLE_SUPABASE_URL!).hostname.split('.')[0]}-auth-token`;
    const session=(actor: Page)=>actor.evaluate(key=>JSON.parse(localStorage.getItem(key)!) as {refresh_token:string;user:{id:string;email:string}},storageKey);
    hosts.push(await seedRealPlanHost(page));
    const handleA=await completeRealPlanHostOnboarding(page);
    const otherPage=await otherContext.newPage();
    hosts.push(await seedRealPlanHost(otherPage));
    const handleB=await completeRealPlanHostOnboarding(otherPage);
    const [a,b]=[await session(page),await session(otherPage)];
    await otherContext.close();
    const palA={...pal,ownerId:a.user.id};
    await page.addInitScript(({pal,remembered,accountsKey})=>{
      if (sessionStorage.getItem('pal-privacy-recap-seeded')) return;
      sessionStorage.setItem('pal-privacy-recap-seeded','1');
      localStorage.setItem('pubmax_account_owner',pal.ownerId);
      localStorage.setItem('pubmax_pub_pal_v1',JSON.stringify(pal));
      localStorage.setItem(accountsKey,JSON.stringify(remembered.map(account=>({...account,lastActiveAt:Date.now()}))));
    },{pal:palA,accountsKey:DEVICE_ACCOUNTS_KEY,remembered:[[a,handleA],[b,handleB]].map(([s,handle])=>{
      const account=s as typeof a;
      return {userId:account.user.id,refreshToken:account.refresh_token,email:account.user.email,handle:handle as string};
    })});
    await page.route('**/api/pub-pal',route=>route.request().method()==='GET'?route.fulfill({json:{pal:palA}}):route.fallback());
    const headers = { 'x-real-ip': ownClientIp };
    const creation = await page.request.post('/api/plans', {
      headers: { ...headers, 'idempotency-key': crypto.randomUUID(), authorization: `Bearer ${hosts[0].accessToken}` },
      data: {
        title: 'Privacy test night', creatorName: 'Disposable host', startTime: new Date().toISOString(),
        stops: STOPS.map(venueId => ({ venueId, venueName: venueId })),
      },
    });
    expect(creation.status()).toBe(201);
    const { plan, memberToken } = await creation.json() as { plan: PlanState; memberToken: string };
    const id = plan.plan.id;
    // A postcard needs two checked-in pubs. Leave the last planned stop unvisited.
    for (const stopPosition of [0, 1]) {
      const arrival = await page.request.post(`/api/plans/${id}/actions`, {
        headers: { ...headers, 'idempotency-key': crypto.randomUUID() },
        data: { memberToken, type: 'arrived', stopPosition },
      });
      expect(arrival.ok()).toBe(true);
    }
    const completion = await page.request.post(`/api/plans/${id}/complete`, {
      headers,
      data: {
        memberToken, expectedRouteRevision: 1, ending: 'get_home',
        endingSelection: {
          kind: 'get_home', optionId: 'transport:nearest-station',
          evidenceSnapshot: { label: 'Nearest station', confidence: 'unknown' },
        },
      },
    });
    expect(completion.ok()).toBe(true);
    await page.goto(`/plan/${id}/recap`);
    const postcard=page.getByTestId('pal-postcard');
    await expect(page.getByRole('heading',{name:'A postcard from Ripley',exact:true})).toBeVisible();
    const visited = plan.stops.slice(0, 2).map(stop => stop.venueName);
    await expect(postcard.getByRole('img', { name: `The route: ${visited.join(', then ')}.`, exact: true })).toBeVisible();
    await postcard.scrollIntoViewIfNeeded();
    await shot(page,'postcard-account-a');
    await page.getByRole('button',{name:`Account options for @${handleA}`,exact:true}).click();
    const menu=page.locator('.authAccountMenu');
    await menu.getByRole('button',{name:'Switch account',exact:true}).click();
    await menu.locator('.authSwitcherRow').filter({has:page.getByText(`@${handleB}`,{exact:true})}).click();
    await expect(page.getByRole('button',{name:`Account options for @${handleB}`,exact:true})).toBeVisible();
    await expect(postcard).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Private recap', exact: true })).toBeVisible();
    await expect(page.getByText('Privacy test night', { exact: false })).toHaveCount(0);
    await shot(page,'postcard-account-b');
  } finally {
    await otherContext.close();
    for (const host of hosts) await host.cleanup();
  }
});

for (const state of ['hidden','deleted'] as const) {
  test(`chat respects the server ${state} state despite a visible cached Pal`, async ({ page }) => {
    await seed(page);
    await page.route('**/api/pub-pal',route=>route.fulfill({json:{pal:state==='hidden'?{...pal,hidden:true}:null}}));
    await page.goto('/pal/chat');
    const companion=page.locator('.palChatCompanion');
    await expect(companion).toBeVisible();
    await expect(page.locator('.siteNavBar .palDoor')).toHaveAttribute('aria-label','Pub Pal, Ripley');
    await expect(companion.locator('[data-genome]')).toHaveCount(0);
    await shot(page,`chat-server-${state}`);
  });
}

test('the Pal page retires personal memories when the live account changes', async ({ page }) => {
  await seed(page);
  await page.route('**/api/pub-pal',route=>route.fulfill({json:{pal}}));
  await page.route('**/api/pub-pal/memories',route=>route.fulfill({json:{memories:[{id:'private-memory-a',palId:pal.id,ownerId:ACCOUNTS.A.id,kind:'preference',provenance:'user_confirmed',value:'Private account A memory',createdAt:pal.createdAt,updatedAt:pal.updatedAt}]}}));
  await page.goto('/pal');
  await expect(page.getByRole('heading',{name:'Ripley',exact:true})).toBeVisible();
  await expect(page.getByText('Private account A memory',{exact:true})).toBeVisible();
  await shot(page,'pal-private-account-a');
  await switchToB(page);
  await expect(page.getByRole('heading',{name:'Ripley',exact:true})).toHaveCount(0);
  await expect(page.getByText('Private account A memory',{exact:true})).toHaveCount(0);
  await shot(page,'pal-private-account-b');
});

async function seedActiveNight(page: Page, clock = Date.now()) {
  const now = new Date(clock-3600000).toISOString();
  await page.route(`**/api/plans/${PLAN_ID}/**`, route => route.fulfill({json:
    route.request().url().endsWith('/session') ? {active:true,role:'host',collaborationAuthorized:true} : {visibility:'member',pals:[],stops:[]}
  }));
  await page.route(`**/api/plans/${PLAN_ID}`, route => route.fulfill({json:{
    plan:{id:PLAN_ID,title:'Disposable private night',startTime:now,createdAt:now,status:'active',routeRevision:1},
    stops:STOPS.map((venueId,position)=>({venueId,venueName:['The Nellie Dean','The Crown & Two Chairmen','The Dog & Duck'][position],position})),crew:[],actions:[],context:{nightArea:'soho'},
  }}));
  await page.addInitScript(({id,ownerId,startTime})=>{
    if(sessionStorage.getItem('private-night-seeded')) return;
    sessionStorage.setItem('private-night-seeded','1');
    localStorage.setItem('pubmax_active_plan',JSON.stringify({version:1,id,ownerId,startTime,stopIndex:0,role:'host'}));
  },{id:PLAN_ID,ownerId:ACCOUNTS.A.id,startTime:now});
}

test('B opens Pal and returns to the map without inheriting A\'s night', async ({page})=>{
  await seed(page);
  await seedActiveNight(page);
  await installDeterministicMapBasemap(page);
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.route('**/api/pub-pal',route=>route.fulfill({json:{pal:{...pal,ownerId:ACCOUNTS.B.id,id:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2',name:'Moss'}}}));
  await page.route('**/api/pub-pal/memories',route=>route.fulfill({json:{memories:[]}}));
  await page.goto('/map');
  await expect(page.locator('.palMapMarker[role="button"]')).toBeVisible({timeout:60000});
  await switchToB(page);
  await openPalPage(page);
  await expect(page.getByRole('heading',{name:'Moss',exact:true})).toBeVisible();
  await page.locator('a[href="/map"]').first().click();
  await expect(page.locator('.palSummon')).toContainText('Moss');
  await expect(page.locator('.palSummon small')).not.toContainText(/Stop|kept/i);
  await expect(page.locator('.palMapMarker[role="button"]')).toHaveCount(0);
  expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('pubmax_active_plan')!).ownerId)).toBe(ACCOUNTS.A.id);
  await shot(page,'map-b-no-inherited-night');
});

test('crew portraits retire with A\'s active night when B signs in', async ({page})=>{
  await seed(page);
  await seedActiveNight(page);
  await installDeterministicMapBasemap(page);
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.route(`**/api/plans/${PLAN_ID}/pals`,route=>route.fulfill({json:{visibility:'member',pals:[{id:'crew-pal-private-a',name:'Private crew A',species:'fox',personality:pal.personality,muted:false}]}}));
  await page.goto('/map');
  const crew=page.locator('.palMapMarker[data-pal-crew]');
  await expect(crew).toHaveCount(1,{timeout:60000});
  await shot(page,'crew-private-account-a');
  await switchToB(page);
  await expect(crew).toHaveCount(0);
  await shot(page,'crew-private-account-b');
});

test('the voice panel and written chat reject A\'s next-stop shortcut for B', async ({page})=>{
  await seed(page);
  await seedActiveNight(page);
  await installDeterministicMapBasemap(page);
  await page.route('**/api/pub-pal',route=>route.fulfill({json:{pal:{...pal,ownerId:ACCOUNTS.B.id,id:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2',name:'Moss'}}}));
  await page.route('**/api/pub-pal/memories',route=>route.fulfill({json:{memories:[]}}));
  await page.route('**/api/pub-pal/voice-token',route=>route.fulfill({json:{available:true,retention:'provider_default'}}));
  let questions = 0;
  await page.route('**/api/pub-pal/chat',route=>{
    if (route.request().method() === 'POST') questions += 1;
    return route.fulfill({json:{answer:'Disposable answer for account B.',cards:[],proposals:[],sources:[],conversationId:'conv_privacyshortcuts'}});
  });
  await page.goto('/map');
  await expect(page.locator('.palMapMarker[role="button"]')).toBeVisible({timeout:60000});
  await switchToB(page);
  await openPalPage(page);
  await expect(page.getByRole('heading',{name:'Moss',exact:true})).toBeVisible();
  const voiceInput=page.getByRole('textbox',{name:/^Message your Pub Pal/});
  await voiceInput.fill('next stop');
  await voiceInput.press('Enter');
  await expect(page).toHaveURL(/\/pal\/chat\?/);
  await expect.poll(()=>questions).toBe(1);
  await expect(page).not.toHaveURL(/\/map/);
  const written=page.getByRole('textbox',{name:'Where, how many, what budget',exact:true});
  await written.fill('next stop');
  await page.getByRole('button',{name:'Ask',exact:true}).click();
  await expect(page).not.toHaveURL(/\/map/);
  await expect.poll(()=>questions).toBe(2);
  await shot(page,'pal-shortcuts-account-b');
});
