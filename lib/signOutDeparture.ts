// The device's side of a sign-out. It has two synchronous steps. The mark comes
// before any request. The session goes when nothing can refuse the sign-out any
// more. From then on a tab that closes in the middle still leaves the person
// signed out, and the next page finishes the rest.

import { forgetAllAppleSignInTokens, forgetAppleSignInToken } from "@/lib/appleSignInToken";
import { hasStoredBrowserSession } from "@/lib/authClient";
import { setSessionAside } from "@/lib/browserSessionStore";
import { deviceAccountOwner, emitDeviceIdentityChanged, releaseDeviceAccountOwner } from "@/lib/deviceAccountIdentity";
import { emitDeviceAccountSessionsChanged, forgetAllDeviceAccounts, forgetDeviceAccount } from "@/lib/deviceAccountSessions";
import { safeLocalStorage, safeSessionStorage } from "@/lib/safeStorage";
import { liftSignOutMark, markSignOut, signOutUnconfirmed } from "@/lib/signOutMark";

/**
 * Mark the device. The session stays, so no other tab changes anything while the
 * sign-out can still be refused. Returns the way back for that case.
 */
export function beginSignOut(): () => void {
  const earlier = signOutUnconfirmed();
  markSignOut();
  return () => { if (!earlier) liftSignOutMark(); };
}

/**
 * Nothing can refuse the sign-out now. The session leaves the browser, and the
 * other tabs follow. Marks again, because a save from another tab can have
 * lifted the mark. Returns whether the browser took the mark.
 */
export function leaveBrowserSession(): boolean {
  markSignOut();
  setSessionAside();
  return signOutUnconfirmed();
}

/** Take the departed account, or every account, off the device's switcher. */
export function forgetDepartedAccounts(departing: string | null, everyone = false): void {
  const local = safeLocalStorage();
  if (everyone) {
    forgetAllDeviceAccounts(local);
    forgetAllAppleSignInTokens(local);
  } else if (departing) {
    forgetDeviceAccount(local, departing);
    forgetAppleSignInToken(local, departing);
  }
}

/** The owner stamp outlives the session only when the page closed in the middle of a sign-out. */
export function finishInterruptedSignOut(): void {
  const local = safeLocalStorage();
  const departed = deviceAccountOwner(local);
  if (!departed || hasStoredBrowserSession(local)) return;
  forgetDepartedAccounts(departed);
  releaseDeviceAccountOwner(local, safeSessionStorage());
  emitDeviceIdentityChanged();
  emitDeviceAccountSessionsChanged();
}
