// The device's side of a sign-out. The first step is synchronous and comes
// before any request, so a tab that closes in the middle still leaves the
// person signed out, and the next page finishes the rest.

import { forgetAllAppleSignInTokens, forgetAppleSignInToken } from "@/lib/appleSignInToken";
import { hasStoredBrowserSession } from "@/lib/authClient";
import { setSessionAside } from "@/lib/browserSessionStore";
import { deviceAccountOwner, emitDeviceIdentityChanged, releaseDeviceAccountOwner } from "@/lib/deviceAccountIdentity";
import { emitDeviceAccountSessionsChanged, forgetAllDeviceAccounts, forgetDeviceAccount } from "@/lib/deviceAccountSessions";
import { safeLocalStorage, safeSessionStorage } from "@/lib/safeStorage";
import { liftSignOutMark, markSignOut, signOutUnconfirmed } from "@/lib/signOutMark";

/** `refused` undoes this step: the person stays signed in and the page says so. */
export function beginSignOut(): { marked: boolean; refused: () => void } {
  const earlier = signOutUnconfirmed();
  markSignOut();
  const putBack = setSessionAside();
  return {
    marked: signOutUnconfirmed(),
    refused: () => {
      putBack();
      if (!earlier) liftSignOutMark();
    },
  };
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
