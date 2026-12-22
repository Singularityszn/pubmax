"use client";

import Link from "next/link";
import { LogIn } from "lucide-react";
import { useSyncExternalStore, type ReactElement } from "react";
import { useAuth } from "@/components/auth/AuthProvider";
import SignInAskShown from "@/components/auth/SignInAskShown";
import { guestBrowseHref, loginPageHeadCopy } from "@/lib/loginPageFraming";
import { clearPubSave, PUB_SAVE_PARAM, readPubSave, safePubSaveReturnTo } from "@/lib/pubSaveIntent";
import { cancelPubVisit, guestPubVisitName } from "@/lib/pubVisitReturn";
import { safeLocalStorage } from "@/lib/safeStorage";
import { signInReason } from "@/lib/signInReason";

function subscribe(update: () => void) {
  window.addEventListener("storage", update);
  return () => window.removeEventListener("storage", update);
}

/** The pub this device recorded when a guest asked to keep it. A link never supplies the name. */
export function useAskedPubName(from: string | null): string | null {
  const token = pubSaveToken(from);
  return useSyncExternalStore(subscribe, () => {
    const storage = safeLocalStorage();
    if (!token) return from ? guestPubVisitName(storage, from) : null;
    const choice = readPubSave(storage);
    return choice && choice.token === token && choice.owner === null ? choice.venueName || null : null;
  }, () => null);
}

export function useLoginHead(from: string | null, options: Parameters<typeof loginPageHeadCopy>[0]) {
  return loginPageHeadCopy({ ...options, from, pubName: useAskedPubName(from) });
}

function pubSaveToken(from: string | null): string | null {
  const path = safePubSaveReturnTo(from);
  return path ? new URLSearchParams(path.split("?")[1]).get(PUB_SAVE_PARAM) : null;
}

/** Adding a second account and a session that is still being read are not asks. */
export function LoginAskShown({ from, adding }: { from: string | null; adding: boolean }): React.JSX.Element | null {
  const { configured, loading } = useAuth();
  return configured && !loading && !adding ? <SignInAskShown ask={signInReason(from).ask} /> : null;
}

/**
 * The one-tap providers, with their place held while the provider read runs.
 * A new account starts with them. A sign-in keeps them below the email door,
 * so providers that arrive late cannot move the field in use.
 */
export function ProviderSlot({ resolved, first, buttons }: {
  resolved: boolean;
  first: boolean;
  buttons: ReactElement;
}): React.JSX.Element {
  if (resolved) return buttons;
  return (
    <div className="authProviders" aria-hidden="true">
      {Array.from({ length: first ? 1 : 2 }, (_, index) => (
        <span key={index} className="authSignIn loginPageSkeletonProvider">
          <span className="authProviderMark" />
        </span>
      ))}
    </div>
  );
}

export function LoginPageFooter({ from, legalLead }: { from: string | null; legalLead?: string }): React.JSX.Element {
  return (
    <footer className="loginPageFoot">
      <Link<string> href={guestBrowseHref(from)} className="loginPageQuietLink" onNavigate={() => {
        cancelPubVisit(safeLocalStorage(), from);
        const token = pubSaveToken(from);
        if (token) clearPubSave(safeLocalStorage(), token);
      }}>
        <LogIn size={14} aria-hidden="true" />
        Browse without signing in
      </Link>
      {legalLead ? <p className="loginPageLegal">
        {legalLead}{" "}<Link href="/terms">terms</Link> and{" "}
        <Link href="/privacy">privacy notice</Link>.
      </p> : null}
    </footer>
  );
}
