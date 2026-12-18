"use client";

// App-wide auth context. The state machine (session restore, sign-in actions,
// account overlays) lives in components/auth/AuthEngine.tsx, a lazy chunk. On
// a cold /map its bytes would share the phone's link with the map engine, so
// there it loads after the first pins or on the reader's first gesture.
// Everywhere else it starts loading as soon as this module runs. Until the
// engine publishes, the context answers "loading" in the shape the engine's
// first render gives, and its actions wait for the engine.

import {
  lazy,
  startTransition,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ComponentProps,
  type ComponentType,
  type ReactNode,
} from "react";

import type { AuthEngine as AuthEngineComponent } from "@/components/auth/AuthEngine";
import { AuthContext, type AuthContextValue } from "@/components/auth/authContext";
import { NO_SOCIAL_AUTH_PROVIDERS } from "@/lib/authProviderAvailability";
import { readProviderAuthState } from "@/lib/authProviderRevision";
import { afterPinsVisible, PINS_VISIBLE_EVENT } from "@/lib/performanceMarks";
import { isAuthConfigured } from "@/lib/supabaseConfig";

export type { AuthContextValue, SignOutScope } from "@/components/auth/authContext";
export { useAuth } from "@/components/auth/authContext";

const importEngine = () => import("@/components/auth/AuthEngine");

type EngineProps = ComponentProps<typeof AuthEngineComponent>;

const AuthEngine = lazy<ComponentType<EngineProps>>(() =>
  importEngine().then(
    (mod) => ({ default: mod.AuthEngine }),
    // A chunk that cannot load leaves the context answering "loading", which
    // every surface already renders neutrally. DeploymentSkewRecovery owns
    // the reload when a deploy moved the chunk.
    () => ({ default: () => null }),
  ),
);

let engineWanted = false;
const wantListeners = new Set<() => void>();

function wantEngine(): void {
  if (engineWanted) return;
  engineWanted = true;
  void importEngine().catch(() => {});
  for (const listener of wantListeners) listener();
}

function subscribeWant(listener: () => void): () => void {
  wantListeners.add(listener);
  return () => wantListeners.delete(listener);
}

const readWant = () => engineWanted;
const readNoWant = () => false;

const INTENT_EVENTS = ["pointerdown", "keydown"] as const;

/** A cold /map keeps the link for the pins; auth is not part of the first pin. */
function holdsForFirstPins(): boolean {
  const { pathname } = window.location;
  if (pathname !== "/map" && pathname !== "/map/") return false;
  return !(performance.getEntriesByName?.(PINS_VISIBLE_EVENT).length > 0);
}

function wantAfterPinsOrIntent(): () => void {
  const want = () => {
    stop();
    wantEngine();
  };
  const cancelPins = afterPinsVisible(want);
  for (const type of INTENT_EVENTS) window.addEventListener(type, want, { capture: true, passive: true });
  function stop() {
    cancelPins();
    for (const type of INTENT_EVENTS) window.removeEventListener(type, want, { capture: true });
  }
  return stop;
}

if (typeof window !== "undefined" && !holdsForFirstPins()) wantEngine();

type AuthBridge = {
  ready: () => Promise<AuthContextValue>;
  publish: (value: AuthContextValue) => void;
  markShown: (value: AuthContextValue) => void;
  currentUserId: () => string | null;
};

// Until the context has shown an engine answer, answers are transitions, so a
// page still hydrating keeps its server HTML, as the engine's deferred first
// change did. Later answers are urgent: an account change must not show the
// departed account for a commit. The engine commits a change one commit before
// the context does; in that commit getCurrentUserId still names the account
// the context shows.
function createAuthBridge(setValue: (value: AuthContextValue) => void): AuthBridge {
  let latest: AuthContextValue | null = null;
  let shown: AuthContextValue | null = null;
  let shownUserId: string | null = null;
  const waiting: Array<(value: AuthContextValue) => void> = [];
  return {
    ready() {
      if (latest) return Promise.resolve(latest);
      wantEngine();
      return new Promise((resolve) => waiting.push(resolve));
    },
    publish(value) {
      latest = value;
      for (const resolve of waiting.splice(0)) resolve(value);
      if (shown) setValue(value);
      else startTransition(() => setValue(value));
    },
    markShown(value) {
      shown = value;
      shownUserId = value.getCurrentUserId();
    },
    currentUserId() {
      if (latest !== shown) return shownUserId;
      return latest?.getCurrentUserId() ?? null;
    },
  };
}

/** Runs its layout effect before any reader's, in the commit that shows a value. */
function ShownMarker({ bridge, value }: { bridge: AuthBridge; value: AuthContextValue | null }): null {
  useLayoutEffect(() => {
    if (value) bridge.markShown(value);
  }, [bridge, value]);
  return null;
}

type AsyncAction =
  | "signInWithGoogle"
  | "signInWithApple"
  | "signInWithMicrosoft"
  | "signInWithEmail"
  | "signOut"
  | "switchAccount"
  | "resumeSignIn";

function pendingAuthValue(bridge: AuthBridge, clerkIntegrationConfigured: boolean): AuthContextValue {
  const forward = <K extends AsyncAction>(key: K): AuthContextValue[K] => {
    const call = async (...args: unknown[]) => {
      const auth = await bridge.ready();
      return (auth[key] as (...a: unknown[]) => unknown)(...args);
    };
    return call as unknown as AuthContextValue[K];
  };
  const configured = isAuthConfigured();
  const supabaseAuthState = readProviderAuthState("supabase");
  const clerkAuthState = readProviderAuthState("clerk");
  return {
    session: null,
    user: null,
    loading: configured,
    configured,
    clerkIntegrationConfigured,
    socialProviders: NO_SOCIAL_AUTH_PROVIDERS,
    socialProvidersResolved: !configured,
    signInWithGoogle: forward("signInWithGoogle"),
    signInWithApple: forward("signInWithApple"),
    signInWithMicrosoft: forward("signInWithMicrosoft"),
    signInWithEmail: forward("signInWithEmail"),
    cancelAuthAttempt: (options) => void bridge.ready().then((auth) => auth.cancelAuthAttempt(options)),
    signOut: forward("signOut"),
    switchAccount: forward("switchAccount"),
    welcomeBack: null,
    resumeSignIn: forward("resumeSignIn"),
    handle: null,
    identityResolved: false,
    identityUnavailable: false,
    retryIdentity: () => void bridge.ready().then((auth) => auth.retryIdentity()),
    accountRevision: 0,
    providerAuthState:
      (configured && supabaseAuthState === "unresolved") ||
      (clerkIntegrationConfigured && clerkAuthState === "unresolved")
        ? "unresolved"
        : supabaseAuthState === "authenticated" ||
            (clerkIntegrationConfigured && clerkAuthState === "authenticated")
          ? "authenticated"
          : supabaseAuthState === "unavailable"
            ? "unavailable"
            : "signed-out",
    supabaseAuthState,
    rejectedContributionAuth: null,
    contributionAuth: null,
    invalidateContributionAuth: () => {},
    getCurrentUserId: bridge.currentUserId,
  };
}

export function AuthProvider({
  children,
  clerkIntegrationConfigured,
}: {
  children?: ReactNode;
  clerkIntegrationConfigured: boolean;
}): React.JSX.Element {
  const wanted = useSyncExternalStore(subscribeWant, readWant, readNoWant);
  const [engineValue, setEngineValue] = useState<AuthContextValue | null>(null);
  const [bridge] = useState(() => createAuthBridge(setEngineValue));
  const pendingValue = useMemo(
    () => pendingAuthValue(bridge, clerkIntegrationConfigured),
    [bridge, clerkIntegrationConfigured],
  );
  const publish = useCallback((value: AuthContextValue) => bridge.publish(value), [bridge]);

  useEffect(() => {
    if (engineWanted) return;
    if (!holdsForFirstPins()) {
      wantEngine();
      return;
    }
    return wantAfterPinsOrIntent();
  }, []);

  // The same element across renders, so a published value does not re-render
  // the engine that published it.
  const engine = useMemo(
    () =>
      wanted ? (
        <Suspense fallback={null}>
          <AuthEngine clerkIntegrationConfigured={clerkIntegrationConfigured} onValue={publish} />
        </Suspense>
      ) : null,
    [wanted, clerkIntegrationConfigured, publish],
  );

  const value = useMemo(
    () => (engineValue ? { ...engineValue, getCurrentUserId: bridge.currentUserId } : pendingValue),
    [bridge, engineValue, pendingValue],
  );

  // The engine comes before the readers so it publishes before their layout
  // effects run.
  return (
    <AuthContext.Provider value={value}>
      <ShownMarker bridge={bridge} value={engineValue} />
      {engine}
      {children}
    </AuthContext.Provider>
  );
}
