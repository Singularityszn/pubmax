// A sign-out that the server has not confirmed yet.
//
// The two sign-in cookies are HttpOnly, so only the server can delete them. A
// sign-out without signal leaves them behind, and a browser that lost its
// storage looks the same. This mark is the difference. It is a cookie, so it
// sits beside the cookies it speaks about, needs no other storage, and reaches
// the server with every request that carries them. While it stands, the server
// reads both sign-in cookies as absent. It names nobody.
//
// The page writes it before any request of the sign-out leaves. Two things
// remove it: the server's answer that deletes the sign-in cookies, and the page
// that sees the server store the cookies of a sign-in the browser still holds.

const SIGN_OUT_MARK_COOKIE = "pubmax_signed_out";

/** 400 days, the longest life Chrome gives a cookie. The resume cookie takes its own life from this one, so the mark never ends first. */
export const SIGN_OUT_MARK_MAX_AGE_SECONDS = 400 * 24 * 60 * 60;

export const SIGN_OUT_MARK_CLEAR = `${SIGN_OUT_MARK_COOKIE}=; Path=/; SameSite=Lax; Max-Age=0`;

/** Does this Cookie header, or `document.cookie`, carry the mark? */
export function carriesSignOutMark(cookies: string | null | undefined): boolean {
  return Boolean(cookies?.split(";").some((part) => part.trim() === `${SIGN_OUT_MARK_COOKIE}=1`));
}

/** Is a sign-out on this device still waiting for the server? */
export function signOutUnconfirmed(): boolean {
  try {
    return carriesSignOutMark(document.cookie);
  } catch {
    return false;
  }
}

/** The cookies of a new sign-in have replaced the ones that the sign-out left. */
export function liftSignOutMark(): void {
  try {
    document.cookie = SIGN_OUT_MARK_CLEAR;
  } catch {
    // The mark stays, and the next save lifts it.
  }
}

export function markSignOut(): void {
  try {
    const secure = window.location.protocol === "https:" ? "; Secure" : "";
    document.cookie = `${SIGN_OUT_MARK_COOKIE}=1; Path=/; SameSite=Lax; Max-Age=${SIGN_OUT_MARK_MAX_AGE_SECONDS}${secure}`;
  } catch {
    // A browser that refuses this cookie holds no sign-in cookies either.
  }
}
