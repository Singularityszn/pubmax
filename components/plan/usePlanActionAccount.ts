"use client";

import { useCallback, useState } from "react";

import { useAuth } from "@/components/auth/authContext";
import { useViewerSession } from "@/components/auth/useViewerSession";
import { deviceAccountOwner } from "@/lib/deviceAccountIdentity";
import { keepGuestPlanForSignIn, openPlanSignIn } from "@/lib/planSignIn";
import { safeLocalStorage, safeSessionStorage } from "@/lib/safeStorage";

export function usePlanActionRecovery() {
  const { user, providerAuthState } = useAuth();
  const [lastOwner, setLastOwner] = useState(user?.id ?? null);
  if (user?.id && user.id !== lastOwner) setLastOwner(user.id);
  return !user && providerAuthState === "unavailable" && !!lastOwner
    && deviceAccountOwner(safeLocalStorage()) === lastOwner;
}

/**
 * `guestMay` opens the gate to a person with no account: to save a Plan, and to
 * share one they host. The server decides what that browser may change.
 */
export function usePlanActionAccount(onBlocked?: (message: string) => void, onSignIn?: () => void, allowRecovery = false, guestMay = false) {
  const { signedIn, signedOut, unresolved } = useViewerSession();
  const recoveringOwner = usePlanActionRecovery();
  return useCallback((prepareReturn?: () => string | null) => {
    if (signedIn || (guestMay && signedOut)) return true;
    if (unresolved && !allowRecovery && !recoveringOwner) {
      onBlocked?.("Still checking your sign-in. Try again in a moment.");
      return false;
    }
    if (onSignIn) {
      onSignIn();
      return false;
    }
    if (!keepGuestPlanForSignIn(safeLocalStorage(), safeSessionStorage())) {
      onBlocked?.(prepareReturn ? "Sign in first, then choose the list again."
        : "Your browser could not keep this Plan for sign-in. Keep this page open and enable site storage.");
      return false;
    }
    const from = prepareReturn ? prepareReturn() : `${window.location.pathname}${window.location.search}${window.location.hash}`;
    if (!from) {
      onBlocked?.("Sign in first, then choose the list again.");
      return false;
    }
    openPlanSignIn(`/login?from=${encodeURIComponent(from)}`);
    return false;
  }, [signedIn, signedOut, guestMay, unresolved, onBlocked, onSignIn, allowRecovery, recoveringOwner]);
}
