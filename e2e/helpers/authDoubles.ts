import { createHmac } from "node:crypto";

import { expect, type Locator, type Page } from "@playwright/test";
import type { DeviceAccountRecord } from "../../lib/deviceAccountSessions";

type RememberedAccount = Pick<DeviceAccountRecord, "userId" | "refreshToken" | "handle">;

export const ACCOUNTS = {
  A: {
    id: "00000000-0000-4000-8000-0000000000a1",
    handle: "karan",
    email: "karan@example.test",
    name: "Karan",
    refreshToken: "pubmaxx-e2e-refresh-token-a",
  },
  B: {
    id: "00000000-0000-4000-8000-0000000000b2",
    handle: "karansznx",
    email: "karanmanoharann@example.test",
    name: "Karan M",
    refreshToken: "pubmaxx-e2e-refresh-token-b",
  },
} as const;

export type AccountKey = keyof typeof ACCOUNTS;
type Account = { id: string; handle: string; email: string; name: string; refreshToken: string };

/** Switch through the control tab's UI, without treating shared storage as its session. */
export async function switchRememberedAccount(page: Page, from: AccountKey, to: AccountKey): Promise<void> {
  const menu = page.locator(".authAccountMenu");
  if (!(await menu.isVisible())) {
    await page.getByRole("button", { name: /Account options/ }).first().click();
  }
  await switchAccountInCard(menu, from, to);
}

export async function switchAccountInCard(menu: Locator, from: AccountKey, to: AccountKey): Promise<void> {
  const target = await pickRememberedAccount(menu, from, to);
  await expect(menu.getByRole("button", { name: `Sign out of @${ACCOUNTS[to].handle}`, exact: true })).toBeVisible();
  await expect(target).toHaveCount(0);
}

// A phone keeps the account menu only on the person's own profile. After a switch there, the page belongs to
// someone else, so the menu yields to the You face, which now opens the new account.
export async function switchAccountOnOwnPhoneProfile(page: Page, from: AccountKey, to: AccountKey): Promise<void> {
  const menu = page.locator(".authAccountMenu");
  await page.getByRole("button", { name: /Account options/ }).first().click();
  await pickRememberedAccount(menu, from, to);
  await expect(page.getByRole("navigation", { name: "Site navigation" }).getByRole("link", { name: "You", exact: true }))
    .toHaveAttribute("href", `/u/${ACCOUNTS[to].handle}`);
  await expect(menu).toBeHidden();
}

async function pickRememberedAccount(menu: Locator, from: AccountKey, to: AccountKey): Promise<Locator> {
  await expect(menu.getByRole("button", { name: `Sign out of @${ACCOUNTS[from].handle}`, exact: true })).toBeVisible();
  const list = menu.locator(".authSwitcherList");
  if (!(await list.isVisible())) {
    await menu.getByRole("button", { name: "Switch account", exact: true }).click();
  }
  // @karan is a prefix of @karansznx. A substring can select the departing account.
  const target = list.locator(".authSwitcherRow").filter({ has: menu.page().getByText(`@${ACCOUNTS[to].handle}`, { exact: true }) });
  await target.click();
  return target;
}

export const AUTH_STORAGE_KEY = "sb-pubmaxx-e2e-auth-token";
export const DEVICE_ACCOUNTS_KEY = "pubmax_device_sessions_v1";
const WHICH_ACCOUNT_KEY = "__e2e_signed_in_account";
const DEVICE_HANDLE_KEY = "pubmax_handle";
const RESUME_COOKIE = "pubmax_session_resume";
const SESSION_HINT = "e2e-session-hint";
const READ_COOKIE = "pubmax_session_read";

function signedReadCredential(account: Account): string {
  const secret = process.env.PUBMAX_E2E_SOCIAL_SIGNING_SECRET;
  if (!secret || Buffer.byteLength(secret) < 32) throw new Error("The browser fixture needs its test signing secret.");
  const claims = base64url(JSON.stringify({ v: 1, uid: account.id, exp: Date.now() + 60 * 60 * 1000 }));
  const signature = createHmac("sha256", secret).update(`auth-read:v1:${claims}`).digest("base64url");
  return `${claims}.${signature}`;
}

export type Stub = {
  /** Whose session the init script installs on the next document. */
  signedInAs: (account: AccountKey | null) => Promise<void>;
  /** The claimed handle the server owns for the signed-in account, or null. */
  setServerHandle: (handle: string | null) => void;
};

/** A cross-origin POST carrying `apikey` needs the preflight answered too. */
const CORS_HEADERS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "*",
  "access-control-allow-methods": "GET,POST,OPTIONS",
} as const;

const JWT_EXPIRY_SECONDS = Math.floor(Date.now() / 1000) + 3_600;

function base64url(value: string): string {
  return Buffer.from(value, "utf8").toString("base64url");
}

/**
 * A structurally valid access token. `setSession` decodes the JWT to read its
 * expiry before it will install a session, so the seeded opaque strings this
 * spec uses elsewhere are not enough for the switch path. No signature is
 * verified here; callback expiry fixtures also use the subject claim.
 */
export function accessJwt(account: Account): string {
  return [
    base64url(JSON.stringify({ alg: "HS256", typ: "JWT" })),
    base64url(
      JSON.stringify({
        sub: account.id,
        session_id: account.id === ACCOUNTS.A.id ? "11111111-1111-4111-8111-111111111111" : "22222222-2222-4222-8222-222222222222",
        email: account.email,
        exp: JWT_EXPIRY_SECONDS,
        role: "authenticated",
        // An emailed-link session: the only kind an unowned callback accepts.
        // `magiclink`, not `otp`: an `otp` session also needs a confirmed
        // email, and one spec answers for an account whose email is not.
        amr: [{ method: "magiclink", timestamp: JWT_EXPIRY_SECONDS - 3_600 }],
      }),
    ),
    base64url("e2e-signature"),
  ].join(".");
}

/** GoTrue rotates a refresh token on use, so a switch must store the new one. */
function rotatedToken(account: Account): string {
  return `${account.refreshToken}-rotated`;
}

function userBody(account: Account, avatarUrl?: string) {
  return {
    id: account.id,
    aud: "authenticated",
    role: "authenticated",
    email: account.email,
    email_confirmed_at: "2026-01-01T00:00:00.000Z",
    app_metadata: {},
    user_metadata: { full_name: account.name, ...(avatarUrl ? { avatar_url: avatarUrl } : {}) },
  };
}

function accountForRefreshToken(token: string | undefined): Account | null {
  if (!token) return null;
  return (
    Object.values(ACCOUNTS).find(
      (account) =>
        account.refreshToken === token || rotatedToken(account) === token,
    ) ?? null
  );
}

/** Which account an Authorization header speaks for, seeded or minted. */
export function accountForBearer(header: string | null | undefined): Account | null {
  if (!header) return null;
  const token = header.replace(/^Bearer\s+/i, "");
  for (const [key, account] of Object.entries(ACCOUNTS)) {
    if (token === `pubmaxx-e2e-access-token-${key}`) return account;
    if (token === accessJwt(account)) return account;
  }
  return null;
}

/**
 * Answer the same-origin provider read (`/api/auth/providers`, #1942). The
 * server reads Supabase's settings for the browser now, and the keyless e2e
 * server's Supabase host is not routable, so unanswered the route is a 503 and
 * every signed-out page logs a console error. Routing the Supabase host in the
 * page no longer reaches that read; this is the boundary to stub instead. Every
 * provider is off, which is what the old `{}` settings double said.
 */
export async function stubSocialAuthProviders(page: Page): Promise<void> {
  await page.route("**/api/auth/providers**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ google: false, apple: false, microsoft: false }),
    }),
  );
}

export async function installAuthDoubles(
  page: Page,
  options: {
    realResumeCookie?: boolean;
    analyticsConsent?: "denied" | "pending";
    providerAvatars?: Partial<Record<AccountKey, string>>;
    accountAId?: string;
  } = {},
): Promise<Stub> {
  const accounts = { ...ACCOUNTS, A: { ...ACCOUNTS.A, id: options.accountAId ?? ACCOUNTS.A.id } };
  const accountByBearer = (header: string | null | undefined): Account | null => {
    const original = accountForBearer(header);
    if (original) return original.id === ACCOUNTS.A.id ? accounts.A : accounts.B;
    const token = header?.replace(/^Bearer\s+/i, "");
    return token === accessJwt(accounts.A) ? accounts.A : null;
  };
  const providerAvatar = (account: Account): string | undefined =>
    options.providerAvatars?.[account.id === accounts.A.id ? "A" : "B"];
  /** undefined: derive the handle from the caller. Otherwise force this answer. */
  let handleOverride: string | null | undefined = undefined;

  // The durable resume cookie is the REAL route, and it carries a real per-IP
  // budget (60 persists an hour, app/api/auth/session). Every signed-in page
  // load in every worker spends one from the same budget, so a suite this size
  // exhausted it and the LATER tests then read a cookie the server had refused
  // to write - a rate limit reading as a broken feature. A test that does not
  // ASSERT the cookie has no business spending that budget, so it answers the
  // persist itself and leaves every other action to the real route.
  if (!options.realResumeCookie) {
    await page.route("**/api/auth/session", async (route) => {
      const request = route.request();
      const body =
        request.method() === "POST"
          ? ((request.postDataJSON() ?? {}) as { action?: string })
          : null;
      if (body?.action === "persist") {
        // The app sends this persist without waiting, so it can land as the
        // test ends. The cookies ride on the answer: a context call here can
        // outlive the test and fail the worker.
        const account = accountByBearer(request.headers().authorization);
        const cookies = [`${RESUME_COOKIE}=${SESSION_HINT}; Path=/; SameSite=Lax`];
        if (account) cookies.push(`${READ_COOKIE}=${signedReadCredential(account)}; Path=/; HttpOnly; SameSite=Lax`);
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          headers: { "set-cookie": cookies.join("\n") },
          body: JSON.stringify({ ok: true }),
        });
        return;
      }
      await route.fallback();
    });
  }

  await page.addInitScript(
    ({ accounts, authStorageKey, whichKey, analyticsConsent, providerAvatars }) => {
      if (analyticsConsent === "pending") {
        window.localStorage.removeItem("pubmaxx:analytics-consent:v1");
      } else {
        window.localStorage.setItem("pubmaxx:analytics-consent:v1", "denied");
      }
      const which = window.localStorage.getItem(whichKey);
      const account = which ? accounts[which as "A" | "B"] : null;
      if (!account) {
        window.localStorage.removeItem(authStorageKey);
        return;
      }
      window.localStorage.setItem(
        authStorageKey,
        JSON.stringify({
          access_token: `pubmaxx-e2e-access-token-${which}`,
          refresh_token: account.refreshToken,
          expires_at: Math.floor(Date.now() / 1000) + 86_400,
          expires_in: 86_400,
          token_type: "bearer",
          user: {
            id: account.id,
            aud: "authenticated",
            role: "authenticated",
            email: account.email,
            app_metadata: {},
            user_metadata: {
              full_name: account.name,
              avatar_url: providerAvatars?.[which as "A" | "B"],
            },
            created_at: "2026-07-29T00:00:00.000Z",
          },
        }),
      );
    },
    {
      accounts,
      providerAvatars: options.providerAvatars,
      authStorageKey: AUTH_STORAGE_KEY,
      whichKey: WHICH_ACCOUNT_KEY,
      analyticsConsent: options.analyticsConsent ?? "denied",
    },
  );

  await stubSocialAuthProviders(page);

  // GoTrue double.
  //
  // Every answer is keyed on the CREDENTIAL the caller sent, not on which
  // account the test last seeded, because a switch is exactly the moment those
  // two disagree: the page asks for account A while the seeded session is B's.
  // A double answering "whoever is signed in" would hand A's session B's user
  // and hide the very defect this spec is about.
  //
  //   POST /auth/v1/token?grant_type=refresh_token → the account holding that
  //     refresh token, with a ROTATED one, exactly as GoTrue rotates on use.
  //   GET  /auth/v1/user                           → the account whose access
  //     token is in the Authorization header.
  await page.route("https://pubmaxx-e2e.supabase.co/**", async (route) => {
    const request = route.request();
    const url = request.url();
    // A cross-origin POST carrying `apikey` is preflighted by the browser.
    if (request.method() === "OPTIONS") {
      await route.fulfill({ status: 204, headers: CORS_HEADERS });
      return;
    }
    if (url.includes("/auth/v1/token")) {
      const sent = (request.postDataJSON() ?? {}) as { refresh_token?: string };
      const original = accountForRefreshToken(sent.refresh_token);
      const account = original?.id === ACCOUNTS.A.id ? accounts.A : original;
      if (!account) {
        await route.fulfill({
          status: 400,
          contentType: "application/json",
          headers: CORS_HEADERS,
          body: JSON.stringify({ error: "invalid_grant" }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        headers: CORS_HEADERS,
        body: JSON.stringify({
          access_token: accessJwt(account),
          refresh_token: rotatedToken(account),
          expires_in: 3_600,
          expires_at: JWT_EXPIRY_SECONDS,
          token_type: "bearer",
          user: userBody(account, providerAvatar(account)),
        }),
      });
      return;
    }
    const bearer = accountByBearer(await request.headerValue("authorization"));
    if (url.includes("/auth/v1/user") && !bearer) {
      await route.fulfill({
        status: 401,
        contentType: "application/json",
        headers: CORS_HEADERS,
        body: JSON.stringify({ message: "Invalid fixture credential", code: "bad_jwt" }),
      });
      return;
    }
    const body =
      url.includes("/auth/v1/user") && bearer
        ? userBody(bearer, providerAvatar(bearer))
        : {};
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: CORS_HEADERS,
      body: JSON.stringify(body),
    });
  });

  // The canonical handle read is keyed on the caller's bearer for the same
  // reason: after a switch the live session is A's, and answering B's handle
  // would let the app name the new account after the previous one.
  await page.route("**/api/identity/handle/current", async (route) => {
    const bearer = accountByBearer(await route.request().headerValue("authorization"));
    if (!bearer) {
      await route.fulfill({ status: 401, json: { code: "UNAUTHENTICATED" } });
      return;
    }
    const handle =
      handleOverride === undefined ? bearer.handle : handleOverride;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ handle }),
    });
  });
  await page.route("**/api/identity/onboarding", async (route) => {
    const bearer = accountByBearer(await route.request().headerValue("authorization"));
    if (!bearer) {
      await route.fulfill({ status: 401, json: { code: "UNAUTHENTICATED" } });
      return;
    }
    const handle =
      handleOverride === undefined ? bearer.handle : handleOverride;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(handle ? { complete: false, handle } : { complete: false }),
    });
  });
  await answerClaimedHandleReads(page, (handle) => {
    if (handleOverride !== undefined) return null;
    return Object.values(ACCOUNTS).find((account) => account.handle === handle) ?? null;
  });

  return {
    async signedInAs(key) {
      handleOverride = undefined;
      await page.evaluate(
        ({ whichKey, value }) => {
          if (value) window.localStorage.setItem(whichKey, value);
          else window.localStorage.removeItem(whichKey);
        },
        { whichKey: WHICH_ACCOUNT_KEY, value: key ?? "" },
      );
    },
    setServerHandle(handle) {
      handleOverride = handle;
    },
  };
}

export type ClaimedHandleOwner = { id: string; handle: string; name: string };

/**
 * A doubled account exists only in the browser. The keyless server stores no
 * handle and no profile row for it, and it cannot verify its bearer. So answer
 * what production answers for a claimed handle: it resolves live and its
 * profile row exists. A handle `ownerOf` does not name reaches the real routes.
 */
export async function answerClaimedHandleReads(
  page: Page,
  ownerOf: (handle: string) => ClaimedHandleOwner | null,
): Promise<void> {
  await page.route("**/api/identity/handle/resolve?**", async (route) => {
    const owner = ownerOf(new URL(route.request().url()).searchParams.get("handle") ?? "");
    if (!owner) {
      await route.fallback();
      return;
    }
    await route.fulfill({
      json: {
        profileId: owner.id,
        requestedHandle: owner.handle,
        currentHandle: owner.handle,
        redirect: false,
        status: "live",
      },
    });
  });
  await page.route(
    (url) => /^\/api\/profiles\/[^/]+$/.test(url.pathname),
    async (route) => {
      const handle = decodeURIComponent(new URL(route.request().url()).pathname.split("/").pop() ?? "");
      const owner = route.request().method() === "GET" ? ownerOf(handle) : null;
      if (!owner) {
        await route.fallback();
        return;
      }
      await route.fulfill({
        json: {
          profile: {
            id: owner.id,
            handle: owner.handle,
            displayName: owner.name,
            visibility: "public",
            createdAt: "2026-08-01T18:00:00.000Z",
            updatedAt: "2026-08-01T18:00:00.000Z",
          },
          projection: "full",
          socialLinks: [],
          counts: { followers: 0, following: 0 },
          viewerFollowing: false,
          followsViewer: false,
        },
      });
    },
  );
}

/**
 * Open a profile route for a handle the keyless server does not store. The
 * server answers its 404 document for it, and the client then renders the
 * profile from the reads the spec answers.
 */
export async function gotoUnstoredProfile(page: Page, path: string): Promise<void> {
  const response = await page.goto(path);
  expect(response?.status(), "the keyless server stores no profile for this handle").toBe(404);
}

/**
 * A signed-in browser carries the durable session cookie on its next document.
 * The keyless server verifies the fixture credential with the test signing key.
 */
export async function addSessionHint(page: Page, url: string, key: AccountKey = "A", userId?: string): Promise<void> {
  await page.context().addCookies([
    { name: READ_COOKIE, value: signedReadCredential({ ...ACCOUNTS[key], id: userId ?? ACCOUNTS[key].id }), domain: new URL(url).hostname, path: "/", httpOnly: true },
  ]);
}

/**
 * The planner opens only for an account with a handle. Account A has one, so
 * this signs A in on every document without navigating. Call it after any init
 * script of the spec's own that clears storage: init scripts run in order.
 */
export async function signInForPlanner(
  page: Page,
  options: Parameters<typeof installAuthDoubles>[1] = {},
): Promise<Stub> {
  await page.addInitScript(
    ({ whichKey, value }) => window.localStorage.setItem(whichKey, value),
    { whichKey: WHICH_ACCOUNT_KEY, value: "A" satisfies AccountKey },
  );
  return installAuthDoubles(page, options);
}

/**
 * Seed the browser as if the account key had signed in before the first load.
 * It opens a page that runs none of the app. A signed-out app page can mark the
 * tab as a guest's, and the account's arrival then clears the Plan in that tab.
 */
export async function seedSignedIn(page: Page, key: AccountKey, userId?: string): Promise<void> {
  await page.goto("/robots.txt");
  await addSessionHint(page, page.url(), key, userId);
  await page.evaluate(
    ({ whichKey, value }) => window.localStorage.setItem(whichKey, value),
    { whichKey: WHICH_ACCOUNT_KEY, value: key },
  );
}

/** The accounts this device remembers, as the switcher's own lane holds them. */
export async function readDeviceAccounts(
  page: Page,
): Promise<RememberedAccount[]> {
  return page.evaluate((key) => {
    try {
      const raw = window.localStorage.getItem(key);
      return raw ? (JSON.parse(raw) as RememberedAccount[]) : [];
    } catch {
      return [];
    }
  }, DEVICE_ACCOUNTS_KEY);
}

/**
 * Both accounts are remembered with their own handles. Count alone is not
 * enough: a row's handle lands after its session, from the identity read, and
 * `switchRememberedAccount` finds a row by that handle.
 */
export async function expectBothAccountsRemembered(page: Page): Promise<void> {
  await expect
    .poll(async () => (await readDeviceAccounts(page)).map((row) => row.handle).sort())
    .toEqual([ACCOUNTS.A.handle, ACCOUNTS.B.handle].sort());
}

export async function readDeviceIdentity(page: Page): Promise<Record<string, string | null>> {
  return page.evaluate((handleKey) => {
    const read = (key: string) => {
      try {
        return window.localStorage.getItem(key);
      } catch {
        return null;
      }
    };
    return {
      handle: read(handleKey),
      nightProfile: read("pubmaxx.night-profile.v1:device"),
      roundAnonymous: read("pubmax_round_anonymous_identity_v1"),
      nudgePending: read("pubmax:identityNudge:pending:v1"),
    };
  }, DEVICE_HANDLE_KEY);
}

export async function resumeCookie(page: Page): Promise<string | null> {
  const cookies = await page.context().cookies();
  return cookies.find((cookie) => cookie.name === RESUME_COOKIE)?.value ?? null;
}

export function decodeResumeCookie(value: string | null): { rt?: string; em?: string } | null {
  if (!value) return null;
  try {
    return JSON.parse(
      Buffer.from(decodeURIComponent(value), "base64url").toString("utf8"),
    ) as { rt?: string; em?: string };
  } catch {
    return null;
  }
}

/** The real password form on /login. Only its server answer is doubled. */
export async function signInWithPassword(page: Page, auth: Stub, account: AccountKey, handle?: null) {
  await page.route("**/api/auth/handle-password", route => route.fulfill({ json: { status: "signed_in",
    session: { access_token: accessJwt(ACCOUNTS[account]), refresh_token: ACCOUNTS[account].refreshToken } } }));
  await page.getByRole("tab", { name: "Sign in", exact: true }).click();
  await page.getByTestId("e2e-login-toggle").click();
  await page.getByTestId("e2e-login-handle").fill(ACCOUNTS[account].handle);
  await page.getByTestId("e2e-login-password").fill("a-disposable-password");
  await auth.signedInAs(account);
  if (handle === null) auth.setServerHandle(null);
  await page.getByTestId("e2e-login-submit").click();
}
