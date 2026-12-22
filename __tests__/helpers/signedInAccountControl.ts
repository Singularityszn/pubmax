import { createElement, createRef } from "react";

import SignedInAccountControl from "@/components/auth/SignedInAccountControl";

/** The signed-in control as SignInButton draws it with a closed, idle menu. */
export function signedInControl(compact = true) {
  return createElement(SignedInAccountControl, {
    compact, clientHydrated: false, menuId: "account-menu", menuOpen: false,
    onToggleMenu: () => {}, onCloseMenu: () => {},
    rootRef: createRef<HTMLDivElement>(), menuRef: createRef<HTMLDivElement>(), triggerRef: createRef<HTMLButtonElement>(),
    busy: false, error: null, onSignOut: () => {},
  });
}

/** SignInButton loads the signed-in control on demand. Hold it loaded so a render settles it. */
export async function preloadSignedInAccountControl(): Promise<void> {
  await import("@/components/auth/SignedInAccountControl");
}
