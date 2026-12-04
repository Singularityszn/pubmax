"use client";

import { useCallback, useLayoutEffect, useRef } from "react";

import { useAuth } from "@/components/auth/authContext";
import { useViewerSession } from "@/components/auth/useViewerSession";
import { deviceAccountOwner } from "@/lib/deviceAccountIdentity";
import { keepGuestPlanForSignIn, openPlanSignIn } from "@/lib/planSignIn";
import { safeLocalStorage, safeSessionStorage } from "@/lib/safeStorage";

export function usePlanActionRecovery() {
  const { user, providerAuthState } = useAuth();
  const lastOwner = useRef(user?.id ?? null);
  useLayoutEffect(() => {
    if (user?.id) lastOwner.current = user.id;
  }, [user?.id]);
  return !user && providerAuthState === "unavailable" && !!lastOwner.current
    && deviceAccountOwner(safeLocalStorage()) === lastOwner.current;
}

export function usePlanActionAccount(onBlocked?: (message: string) => void, onSignIn?: () => void, allowRecovery = false) {
  const { signedIn, unresolved } = useViewerSession();
  const recoveringOwner = usePlanActionRecovery();
  return useCallback(() => {
    if (signedIn) return true;
    if (unresolved && !allowRecovery && !recoveringOwner) {
      onBlocked?.("Still checking your sign-in. Try again in a moment.");
      return false;
    }
    if (onSignIn) {
      onSignIn();
      return false;
    }
    if (!keepGuestPlanForSignIn(safeLocalStorage(), safeSessionStorage())) {
      onBlocked?.("Your browser could not keep this Plan for sign-in. Keep this page open and enable site storage.");
      return false;
    }
    const from = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    openPlanSignIn(`/login?from=${encodeURIComponent(from)}`);
    return false;
  }, [signedIn, unresolved, onBlocked, onSignIn, allowRecovery, recoveringOwner]);
}
