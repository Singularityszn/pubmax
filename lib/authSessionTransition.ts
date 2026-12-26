import type { Session } from "@supabase/supabase-js";

export type AuthSessionTransitionTracker = {
  update: (event: string | null, nextUserId: string | null) => boolean;
  currentUserId: () => string | null;
};

/**
 * Tells a person SIGNING IN from the page finding a session it already had.
 *
 * supabase-js announces a stored session on every cold load as `SIGNED_IN`
 * (its own session recovery does it during `initialize`), and a subscriber
 * registered while that runs hears it BEFORE the `INITIAL_SESSION` that settles
 * the boot. Read as a transition from no session, that is a sign-in on every
 * page load: a "Welcome back" greeting each time and an inflated
 * `user_signed_in` count. A sign-in is only a `SIGNED_IN` that arrives after
 * the boot settled, so nothing before `INITIAL_SESSION` counts.
 */
export function createAuthSessionTransitionTracker(): AuthSessionTransitionTracker {
  let currentUserId: string | null = null;
  let bootSettled = false;

  return {
    update(event, nextUserId) {
      if (event === "INITIAL_SESSION") bootSettled = true;
      const signedIn = event === "SIGNED_IN"
        && bootSettled
        && currentUserId === null
        && nextUserId !== null;
      currentUserId = nextUserId;
      return signedIn;
    },
    currentUserId() {
      return currentUserId;
    },
  };
}

/**
 * A refresh or the first read changes nothing about who this is. Any other event
 * may have (a new password, another sign-in), so the page's shared identity read
 * is dropped and the next surface asks again.
 */
export function mayChangeIdentity(event: string): boolean {
  return event !== "TOKEN_REFRESHED" && event !== "INITIAL_SESSION";
}

/**
 * True when a SIGNED_IN brings exactly the session this tab already installed.
 *
 * supabase-js announces the stored session again each time a tab loads or comes
 * to the front, and posts that to every other tab. A new token, another account
 * or a changed user record is news, so it answers false.
 */
export function repeatsInstalledSession(event: string, next: Session | null, installed: Session | null): boolean {
  return event === "SIGNED_IN" && next !== null && installed !== null
    && next.user.id === installed.user.id
    && next.access_token === installed.access_token
    && next.refresh_token === installed.refresh_token
    && JSON.stringify(next.user) === JSON.stringify(installed.user);
}
