import type { Session } from "@supabase/supabase-js";
import { readProviderAuthState, subscribeProviderIdentityRevision } from "@/lib/authProviderRevision";

import {
  fetchResumeHint,
  redeemPersistedSession,
  type RedeemResult,
  type ResumeHintReadOutcome,
} from "@/lib/authSessionResumeClient";

export type BrowserAuthSession = {
  getSession: () => Promise<{ data: { session: Session | null } }>;
  setSession: (session: {
    access_token: string;
    refresh_token: string;
  }) => Promise<{ error: unknown | null }>;
};

export type AuthSessionBootstrapOutcome =
  | { status: "local"; session: Session }
  | {
      status: "restored";
      session: { access_token: string; refresh_token: string };
    }
  | { status: "expired"; maskedEmail: string | null }
  | { status: "none" }
  | { status: "banned"; message: string }
  | { status: "unavailable" };

export type AuthSessionBootstrapDeps = {
  readHint?: () => Promise<ResumeHintReadOutcome>;
  redeem?: () => Promise<RedeemResult>;
  current?: () => boolean;
};

/** Two bounded same-origin resume calls can run on a slow mobile connection. */
export const AUTH_SESSION_BOOTSTRAP_TIMEOUT_MS = 20_000;

export async function waitForNativeEmailReadiness(): Promise<boolean> {
  const state = () => readProviderAuthState("supabase");
  if (state() !== "unresolved") return state() === "signed-out";
  return new Promise((resolve) => {
    let stop = () => {};
    const finish = (ready: boolean) => { window.clearTimeout(timer); stop(); resolve(ready); };
    const timer = window.setTimeout(() => finish(false), AUTH_SESSION_BOOTSTRAP_TIMEOUT_MS);
    stop = subscribeProviderIdentityRevision(() => {
      if (state() !== "unresolved") finish(state() === "signed-out");
    });
    if (state() !== "unresolved") finish(state() === "signed-out");
  });
}

/**
 * Resolve browser auth from the SDK and the durable resume cookie.
 *
 * The local Supabase session is the fast path. A missing local session is not
 * proof of sign-out because iOS Safari and browser storage pressure can evict
 * it. Probe local storage for one microtask, then read the durable hint in
 * parallel with any slower local lookup. A missing hint still waits for the
 * local read, because cookie absence cannot overrule a valid browser session.
 *
 * The provider's bootstrap ceiling bounds this SDK lookup.
 * AuthProvider's answer before client loading is separate from this lookup
 * and must not overrule a pending SDK read.
 */
export async function bootstrapAuthSession(
  auth: BrowserAuthSession,
  deps: AuthSessionBootstrapDeps = {},
): Promise<AuthSessionBootstrapOutcome> {
  const current = deps.current ?? (() => true);
  if (!current()) return { status: "none" };
  let localSettled = false;
  let localSession: Session | null = null;
  let localReadFailed = false;
  let localSessionPromise: Promise<Session | null>;
  try {
    localSessionPromise = auth
      .getSession()
      .then(({ data }) => {
        localSettled = true;
        localSession = data.session ?? null;
        return localSession;
      })
      .catch(() => {
        localSettled = true;
        localReadFailed = true;
        localSession = null;
        return null;
      });
  } catch {
    localSettled = true;
    localReadFailed = true;
    localSessionPromise = Promise.resolve(null);
  }

  // Preserve the no-cookie fast path for a settled local session without
  // starting a resume request that cannot be needed.
  await Promise.resolve();
  if (!current()) return { status: "none" };
  if (localSettled && localReadFailed) return { status: "unavailable" };
  if (localSettled && localSession) return { status: "local", session: localSession };

  const readHint = deps.readHint ?? fetchResumeHint;
  const redeem = deps.redeem ?? redeemPersistedSession;
  let hint: ResumeHintReadOutcome;
  try {
    hint = await readHint();
  } catch {
    return { status: "unavailable" };
  }
  if (!current()) return { status: "none" };
  if (hint.status === "unavailable") return { status: "unavailable" };

  const resolvedLocalSession = await localSessionPromise;
  if (!current()) return { status: "none" };
  if (localReadFailed) return { status: "unavailable" };
  if (resolvedLocalSession) {
    try { await (await import("@/lib/planPushRegistration")).preparePlanPushAccount(resolvedLocalSession.access_token); }
    catch { return { status: "unavailable" }; }
    return { status: "local", session: resolvedLocalSession };
  }
  if (hint.status === "absent") return { status: "none" };

  let restored: RedeemResult;
  try {
    restored = await redeem();
  } catch {
    return { status: "unavailable" };
  }
  if (!current()) return { status: "none" };
  if (restored.status !== "restored") return restored;

  try {
    const { withPlanPushAccount } = await import("@/lib/planPushRegistration");
    const result = await withPlanPushAccount(restored.session.access_token, () => auth.setSession(restored.session));
    if (result.error) return { status: "unavailable" };
  } catch {
    return { status: "unavailable" };
  }
  return { status: "restored", session: restored.session };
}
