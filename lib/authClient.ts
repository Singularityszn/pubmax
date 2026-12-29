// Browser-only Supabase Auth clients.
//
// This is DISTINCT from lib/supabase.ts: that module is the server-only ADMIN
// client (service-role key, no session persistence).
// This one runs in the browser, is built from the public anon/publishable key,
// and handles sign-in and password recovery through Supabase Auth.
// It never touches privileged tables.
//
// The canonical singleton uses implicit auth so an email link can complete
// in another browser. A verifier confined to the requesting browser would
// prevent that exchange. AuthProvider establishes the marked callback session.
// The separate iPhone PKCE client and guarded canonical installer follow
// docs/rules/ios-native-auth-return.md. The email transport is owned by
// docs/rules/ios-native-email-return.md.

import type { Session, SupabaseClient } from "@supabase/supabase-js";
import { markPubmaxTiming } from "@/lib/performanceMarks";
import { holdsSession, noteRefreshAnswer } from "@/lib/authHeldSession";
import { isAuthAttemptId } from "@/lib/authRedirect";
import { noteGuestPlanSignIn } from "@/lib/guestPlanAsk";
import { forgetTabSignIn } from "@/lib/guestPlanProof";
import { safeSessionStorage } from "@/lib/safeStorage";
import { withAuthFetchTimeout } from "@/lib/authFetch";
import { providerOwnsSession, readProviderAccountSignal } from "@/lib/authProviderRevision";
import { discardBody } from "@/lib/responseBody";
import { resolveSupabaseConfig } from "@/lib/supabaseConfig";
import { browserResumePersistence } from "@/lib/authResumePersistence";
import { setSessionStorageSlot, withSessionAside } from "@/lib/browserSessionStore";

// The default dynamic import keeps @supabase/supabase-js off unrelated routes.
// Messages preload the factory through MessageAuthWarmup without constructing
// a client, so session restoration does not wait for another module download.
// The module import and canonical client construction are memoized so concurrent
// callers share the canonical client. `cached` mirrors the resolved
// client synchronously for the best-effort sync accessor below.
let modulePromise: Promise<Pick<typeof import("@supabase/supabase-js"), "createClient">> | undefined;
let clientPromise: Promise<SupabaseClient | null> | undefined;
let cached: SupabaseClient | null | undefined;
// Resolves with the first client any caller builds. Work that only a signed-in
// reader has waits on it instead of loading supabase-js itself.
let announceClient: (client: SupabaseClient) => void = () => {};
const clientBuilt = new Promise<SupabaseClient>((resolve) => {
  announceClient = resolve;
});

export function preloadSupabaseBrowserFactory(createClient: typeof import("@supabase/supabase-js")["createClient"]): void {
  if (typeof window !== "undefined") modulePromise ??= Promise.resolve({ createClient });
}

type NativeInstallation = { auth: SupabaseClient["auth"]; session: Session; current: () => boolean; settled: boolean };
type RecoverySession = Pick<Session, "access_token" | "refresh_token" | "expires_at"> & { user: { id: string } };
let nativeInstallation: NativeInstallation | null = null;
let canonicalStorage: { storage: Storage; key: string } | null = null;
let recoveryInstallation: { session: RecoverySession; current: () => boolean; previous: string | null; published: boolean } | null = null;

function sameNativeTokens(value: unknown, session: Pick<Session, "access_token" | "refresh_token">): boolean {
  const candidate = value as Partial<Session> | null;
  return candidate?.access_token === session.access_token && candidate.refresh_token === session.refresh_token;
}

function sameNativeSession(value: unknown, session: Pick<Session, "access_token" | "refresh_token"> & { user: { id: string } }): boolean {
  return (value as Partial<Session> | null)?.user?.id === session.user.id && sameNativeTokens(value, session);
}

export function nativeSessionInstallationPending(session: Session | null): boolean {
  return !!session && !!nativeInstallation && sameNativeTokens(session, nativeInstallation.session);
}

/** True while a native sign-in, a password reset or a lost-session recovery installs its session. */
export function sessionInstallationInFlight(): boolean {
  return nativeInstallation !== null || recoveryInstallation !== null;
}

export function discardCancelledNativeSessionInstallation(): void {
  const pending = nativeInstallation;
  if (!pending || pending.current() || pending.auth !== cached?.auth || !canonicalStorage) return;
  const { storage, key } = canonicalStorage;
  try {
    const raw = storage.getItem(key);
    if (raw && sameNativeSession(JSON.parse(raw), pending.session)) storage.removeItem(key);
  } catch {}
  forgetTabSignIn(safeSessionStorage(), pending.session.access_token);
  if (pending.settled && nativeInstallation === pending) nativeInstallation = null;
}

export function finishNativeSessionInstallation(session: Session): boolean {
  const pending = nativeInstallation;
  if (!pending || !pending.settled || !pending.current() || !sameNativeSession(session, pending.session)) return false;
  nativeInstallation = null;
  return true;
}

export async function installNativeSession(
  auth: SupabaseClient["auth"], session: Session, current: () => boolean, attempt?: string,
): Promise<Awaited<ReturnType<SupabaseClient["auth"]["setSession"]>> | null> {
  const active = await auth.getSession();
  if (active.error || active.data.session || nativeInstallation || recoveryInstallation || !current() || (auth === cached?.auth && !canonicalStorage)) return null;
  const pending = { auth, session, current, settled: false };
  nativeInstallation = pending;
  let established = false;
  // The native flow has checked that this session answers `attempt`.
  if (attempt) noteGuestPlanSignIn(attempt, session.user.id);
  try {
    const { withTabSignIn } = await import("@/lib/planPushRegistration");
    const installed = await withTabSignIn(session.access_token, () => current() ? auth.setSession({ access_token: session.access_token, refresh_token: session.refresh_token }) : Promise.resolve(null), true);
    if (!installed) return null;
    established = current() && !installed.error && sameNativeSession(installed.data.session, session);
    return current() ? installed : null;
  } catch { return null; }
  finally {
    pending.settled = true;
    if (!established) forgetTabSignIn(safeSessionStorage(), session.access_token);
    if (!established && attempt) noteGuestPlanSignIn(attempt, null);
    try { discardCancelledNativeSessionInstallation(); }
    finally { if (!established && nativeInstallation === pending) nativeInstallation = null; }
  }
}

export function captureRecoverySessionBaseline(): { value: string | null; matches: () => boolean } | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (typeof window === "undefined" || !url || !isAuthConfigured()) return null;
  const storage = windowLocalStorage();
  if (!storage) return null;
  const key = browserSessionStorageKey(url);
  try {
    const value = storage.getItem(key);
    return { value, matches: () => {
      try { return storage.getItem(key) === value; } catch { return false; }
    } };
  } catch { return null; }
}

export async function installRecoveredSession(
  session: RecoverySession, current: () => boolean, baseline: ReturnType<typeof captureRecoverySessionBaseline>,
): Promise<"installed" | "retry" | "unavailable"> {
  const client = await ensureSupabaseBrowser();
  if (!client || !canonicalStorage || !baseline) return "unavailable";
  if (!current() || !baseline.matches() || nativeInstallation || recoveryInstallation) return "retry";
  const initialized = await client.auth.initialize();
  if (initialized.error || !current() || !baseline.matches() || nativeInstallation || recoveryInstallation) return "retry";
  if (typeof session.expires_at !== "number" || session.expires_at * 1000 <= Date.now() + 60_000) return "retry";
  const { storage, key } = canonicalStorage;
  const pending = { session, current, previous: baseline.value, published: false };
  recoveryInstallation = pending;
  try {
    const { withPlanPushAccount } = await import("@/lib/planPushRegistration");
    const result = await withPlanPushAccount(session.access_token, () => current() && baseline.matches() ? client.auth.setSession({ access_token: session.access_token, refresh_token: session.refresh_token }) : Promise.resolve(null));
    if (!result) return "retry";
    const stored = JSON.parse(storage.getItem(key) ?? "null");
    return !result.error && !!result.data.session && sameNativeSession(stored, result.data.session) &&
      (pending.published || current()) ? "installed" : "retry";
  } catch (error) {
    return error !== null && typeof error === "object" && "name" in error &&
      ["QuotaExceededError", "SecurityError"].includes(String(error.name)) ? "unavailable" : "retry";
  }
  finally { if (recoveryInstallation === pending) recoveryInstallation = null; }
}

export async function installResumedSession(
  tokens: Pick<Session, "access_token" | "refresh_token">,
  userId: string, current: () => boolean,
  baseline: ReturnType<typeof captureRecoverySessionBaseline>,
): ReturnType<typeof installRecoveredSession> {
  try {
    const payload = tokens.access_token.split(".")[1];
    if (!payload) return "unavailable";
    // Claims restrict the account and expiry. setSession verifies the token.
    const claims: unknown = JSON.parse(atob(payload.replace(/-/g, "+").replace(/_/g, "/")));
    if (!claims || typeof claims !== "object" || !("sub" in claims) || claims.sub !== userId ||
        !("exp" in claims) || typeof claims.exp !== "number") return "unavailable";
    return await installRecoveredSession({ ...tokens, user: { id: userId }, expires_at: claims.exp }, current, baseline);
  } catch { return "unavailable"; }
}

export function ignoreStaleRecoverySessionEvent(session: Session | null): boolean {
  const pending = recoveryInstallation;
  if (!pending || !session || !sameNativeTokens(session, pending.session) || !canonicalStorage) return false;
  const { storage, key } = canonicalStorage;
  try {
    const stored = JSON.parse(storage.getItem(key) ?? "null");
    if (!sameNativeSession(stored, session)) return true;
    if (!pending.current() && !pending.published) {
      if (pending.previous === null) storage.removeItem(key);
      else storage.setItem(key, pending.previous);
      return true;
    }
    pending.published = true;
    return false;
  } catch { return true; }
}

function browserSessionStorageKey(url: string): string {
  return `sb-${new URL(url).hostname.split(".")[0]}-auth-token`;
}

function buildBrowserClient(): Promise<SupabaseClient | null> {
  return (async () => {
    const config = resolveSupabaseConfig(
      process.env.NEXT_PUBLIC_SUPABASE_URL,
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
      {
        expectedKeyRole: "publishable",
        allowUnknownKeyRole: process.env.NODE_ENV !== "production",
      },
    );
    if (!config) return null;

    markPubmaxTiming("pubmax:auth-sdk-requested");
    const { createClient } = await (modulePromise ??= import("@supabase/supabase-js"));
    markPubmaxTiming("pubmax:auth-sdk-imported");
    const storageKey = browserSessionStorageKey(config.url);
    let storage: Storage | null = null;
    try {
      const candidate = window.localStorage;
      if (candidate) {
        const probe = `sb-localstorage-test-${Math.random()}`;
        candidate.setItem(probe, probe);
        candidate.removeItem(probe);
        storage = candidate;
      }
    } catch {}
    canonicalStorage = storage ? { storage, key: storageKey } : null;
    setSessionStorageSlot(canonicalStorage);
    const browserStorage = storage;
    const request = globalThis.fetch.bind(globalThis);
    cached = createClient(config.url, config.key, {
      global: {
        fetch: browserResumePersistence.wrapFetch(withAuthFetchTimeout(async (input, init) => {
          // recoverySessionInstall.test.ts pins the SDK request shape and suspended-tab refresh refusal.
          const recovering = recoveryInstallation;
          if (recovering && typeof init?.body === "string") {
            let refreshToken: unknown;
            try {
              const body: unknown = JSON.parse(init.body);
              if (body && typeof body === "object" && "refresh_token" in body) refreshToken = body.refresh_token;
            } catch {}
            const url = input instanceof Request ? input.url : String(input);
            if (refreshToken === recovering.session.refresh_token && new URL(url).pathname === "/auth/v1/token") {
              throw new Error("Recovery installation needs a fresh session.");
            }
          }
          const pending = nativeInstallation;
          const response = await request(input, init);
          await noteRefreshAnswer(response, init?.body, browserStorage, storageKey);
          if (pending?.auth === cached?.auth && pending && !response.ok &&
              new URL(String(input)).pathname === "/auth/v1/user") {
            for (const [name, value] of new Headers(init?.headers)) {
              if (name === "authorization" && value === `Bearer ${pending.session.access_token}`) {
                discardBody(response);
                throw new Error("Native session verification failed.");
              }
            }
          }
          return response;
        }), browserStorage),
      },
      auth: {
        ...(browserStorage ? { storage: withSessionAside({
          getItem: (key: string) => browserStorage.getItem(key),
          setItem: (key: string, value: string) => {
            const recovering = recoveryInstallation;
            if (key === storageKey && recovering && sameNativeTokens(JSON.parse(value), recovering.session)) {
              if (!sameNativeSession(JSON.parse(value), recovering.session) || !recovering.current() || browserStorage.getItem(key) !== recovering.previous) throw new Error("Recovery session installation lost ownership.");
            }
            const pending = nativeInstallation;
            if (key === storageKey && pending && pending.auth === cached?.auth && sameNativeTokens(JSON.parse(value), pending.session)) {
              if (!sameNativeSession(JSON.parse(value), pending.session) || !pending.current() || browserStorage.getItem(key) !== null) throw new Error("Native session installation lost ownership.");
            }
            browserStorage.setItem(key, value);
          },
          removeItem: (key: string) => { if (!holdsSession(key)) browserStorage.removeItem(key); },
        }) } : {}),
        // Keep the session in this browser and refresh it in the background.
        persistSession: true,
        autoRefreshToken: true,
        // AuthProvider establishes the session from the callback fragment
        // explicitly so failures can be surfaced and one-time tokens are
        // always scrubbed from the URL before any await. Automatic detection
        // would race this lazily-loaded client against that scrub.
        detectSessionInUrl: false,
        flowType: "implicit",
      },
    });
    markPubmaxTiming("pubmax:auth-client-built");
    announceClient(cached);
    return cached;
  })();
}

/**
 * The browser Supabase client, loading the supabase-js chunk on first call and
 * memoizing it. Resolves to null when the public env is absent (UI degrades to
 * "sign-in unavailable") or during SSR (no window/localStorage to persist into).
 * Auth-correctness-critical callers (AuthProvider, getAccessToken) await this.
 */
export function ensureSupabaseBrowser(): Promise<SupabaseClient | null> {
  // No window → server render. Never import the chunk on the server.
  if (typeof window === "undefined") return Promise.resolve(null);
  if (clientPromise) return clientPromise;

  const pending = buildBrowserClient();
  clientPromise = pending.then(
    (client) => {
      if (client === null) clientPromise = undefined;
      return client;
    },
    (error: unknown) => {
      clientPromise = undefined;
      modulePromise = undefined;
      throw error;
    },
  );
  return clientPromise;
}

/**
 * Best-effort synchronous accessor for realtime subscribe helpers.
 * Returns the loaded client or null while the caller uses its poll fallback.
 * Loading follows ensureSupabaseBrowserForSession, so a passive read cannot
 * bypass the auth loading gate in lib/authClientTurn.ts.
 */
export function getSupabaseBrowser(): SupabaseClient | null {
  if (typeof window === "undefined") return null;
  if (cached !== undefined) return cached;
  void ensureSupabaseBrowserForSession();
  return null;
}

function windowLocalStorage(): Pick<Storage, "getItem"> | null {
  try {
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

/** True before any client starts when no session key is readable. This does not prove sign-out. */
function signedOutBeforeClient(): boolean {
  return cached === undefined && !clientPromise && !hasStoredBrowserSession(windowLocalStorage());
}

/**
 * The browser client for work that only a signed-in reader has, such as a
 * private realtime channel. With a stored session it loads the client like
 * ensureSupabaseBrowser. With none it does not load supabase-js: it resolves
 * when another caller builds the client, so a later sign-in still reaches
 * the caller. lib/authClientTurn.ts owns AuthProvider's loading conditions.
 */
export function ensureSupabaseBrowserForSession(): Promise<SupabaseClient | null> {
  if (typeof window === "undefined") return Promise.resolve(null);
  return signedOutBeforeClient() ? clientBuilt : ensureSupabaseBrowser();
}

/**
 * True when the configured project's Supabase session key is present.
 * Missing or unreadable storage returns false without loading supabase-js.
 */
export function hasStoredBrowserSession(storage: Pick<Storage, "getItem"> | null): boolean {
  return storedBrowserSession(storage) !== null;
}

/** The account of the stored session, also when that session has expired. */
export function storedBrowserSessionUser(storage: Pick<Storage, "getItem"> | null): string | null {
  try {
    const userId = (JSON.parse(storedBrowserSession(storage) ?? "null") as { user?: { id?: unknown } } | null)?.user?.id;
    return typeof userId === "string" ? userId : null;
  } catch {
    return null;
  }
}

function storedBrowserSession(storage: Pick<Storage, "getItem"> | null): string | null {
  const config = resolveSupabaseConfig(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    {
      expectedKeyRole: "publishable",
      allowUnknownKeyRole: process.env.NODE_ENV !== "production",
    },
  );
  if (!config || !storage) return null;
  try {
    return storage.getItem(browserSessionStorageKey(config.url));
  } catch {
    return null;
  }
}

/** True when the public Supabase env is present (browser sign-in can be shown). */
export function isAuthConfigured(): boolean {
  return resolveSupabaseConfig(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    {
      expectedKeyRole: "publishable",
      allowUnknownKeyRole: process.env.NODE_ENV !== "production",
    },
  ) !== null;
}

/**
 * The SDK's storage read can lag the provider's account event.
 * Release a Supabase token only when its owner matches that provider's account
 * and the account signal captured before the read remains active.
 * A sign-out and return to the same account also invalidates that read.
 * Unavailable browser auth, a failed session read or an ownership mismatch
 * returns null. Browser-client initialisation can reject.
 * The transport in lib/authedFetch.ts decides whether a missing token permits
 * an anonymous request or requires a retry or refusal.
 */
export async function getAccessToken(): Promise<string | null> {
  // A token lookup must not start the client without a readable session key.
  if (typeof window !== "undefined" && signedOutBeforeClient()) return null;
  const accountSignal = readProviderAccountSignal();
  const supabase = await ensureSupabaseBrowser();
  if (!supabase) return null;
  try {
    const { data } = await supabase.auth.getSession();
    const session = data.session;
    if (accountSignal.aborted || !providerOwnsSession("supabase", session?.user?.id)) return null;
    return session?.access_token ?? null;
  } catch {
    return null;
  }
}

export async function createNativeAuthClient(attemptId: string): Promise<SupabaseClient | null> {
  if (typeof window === "undefined" || !isAuthAttemptId(attemptId)) return null;
  const config = resolveSupabaseConfig(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    { expectedKeyRole: "publishable", allowUnknownKeyRole: process.env.NODE_ENV !== "production" },
  );
  if (!config) return null;
  const { createClient } = await import("@supabase/supabase-js");
  return createClient(config.url, config.key, {
    global: { fetch: withAuthFetchTimeout(globalThis.fetch.bind(globalThis)) },
    auth: {
      storageKey: `pubmax-native-auth-${attemptId}`,
      flowType: "pkce",
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}

export async function createIsolatedAuth(): Promise<SupabaseClient["auth"] | null> {
  if (typeof window === "undefined") return null;
  const config = resolveSupabaseConfig(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    { expectedKeyRole: "publishable", allowUnknownKeyRole: process.env.NODE_ENV !== "production" });
  if (!config) return null;
  const { createClient } = await (modulePromise ??= import("@supabase/supabase-js"));
  const client = createClient(config.url, config.key, {
    auth: { storageKey: `pubmax-isolated-auth-${crypto.randomUUID()}`, persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: withAuthFetchTimeout(globalThis.fetch.bind(globalThis)) },
  });
  await client.auth.initialize();
  await client.auth.stopAutoRefresh();
  return client.auth;
}
