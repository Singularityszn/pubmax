"use client";

import Link from "next/link";
import { ICON_SIZE } from "@/lib/iconScale";
import { LogIn } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactElement } from "react";
import { useAuth } from "@/components/auth/AuthProvider";
import SignInAskShown from "@/components/auth/SignInAskShown";
import { guestBrowseHref, loginPageHeadCopy } from "@/lib/loginPageFraming";
import { clearPubSave, PUB_SAVE_PARAM, readPubSave, safePubSaveReturnTo } from "@/lib/pubSaveIntent";
import { cancelPubVisit, guestPubVisitName } from "@/lib/pubVisitReturn";
import { canReturnToGuestDraft } from "@/lib/planSignIn";
import { safeLocalStorage, safeSessionStorage } from "@/lib/safeStorage";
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
 * If a field below is in use when the read ends, the slot keeps its
 * height, so a read that finds fewer buttons cannot move it.
 */
export function ProviderSlot({ resolved, buttons }: {
  resolved: boolean;
  buttons: ReactElement;
}): React.JSX.Element {
  const slot = useRef<HTMLDivElement>(null);
  const [heldHeight, setHeldHeight] = useState<number>();
  useEffect(() => {
    const options = slot.current?.nextElementSibling ? slot.current.parentElement : null;
    if (resolved || !options) return;
    const hold = () => setHeldHeight(slot.current?.offsetHeight);
    // The server sends the form, so a person can reach a field before this runs.
    if (options.contains(document.activeElement) || [...options.querySelectorAll("input")].some((field) => field.value)) hold();
    options.addEventListener("focusin", hold);
    options.addEventListener("input", hold);
    return () => {
      options.removeEventListener("focusin", hold);
      options.removeEventListener("input", hold);
    };
  }, [resolved]);
  if (resolved && heldHeight === undefined) return buttons;
  return (
    <div ref={slot} style={{ minHeight: heldHeight }}>
      {resolved ? buttons : (
        <div className="authProviders" aria-hidden="true">
          {Array.from({ length: 2 }, (_, index) => (
            <span key={index} className="authSignIn loginPageSkeletonProvider">
              <span className="authProviderMark" />
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

export function LoginPageFooter({ from, legalLead }: { from: string | null; legalLead?: string }): React.JSX.Element {
  const href = guestBrowseHref(from);
  const backToDraft = useSyncExternalStore(subscribe,
    () => href.split(/[?#]/)[0] === "/plan" && canReturnToGuestDraft(safeLocalStorage(), safeSessionStorage(), from),
    () => false);
  return (
    <footer className="loginPageFoot">
      <Link<string> href={href} prefetch={href.startsWith("/map") ? false : null} replace={backToDraft} className="loginPageQuietLink" onNavigate={(event) => {
        cancelPubVisit(safeLocalStorage(), from);
        const token = pubSaveToken(from);
        if (token) clearPubSave(safeLocalStorage(), token);
        if (!backToDraft) return;
        // Closing the original draft takes the guest back to the pub.
        const index = window.navigation?.currentEntry?.index ?? -1;
        if (index > 0 && window.navigation.entries()[index - 1]?.url === new URL(href, location.origin).href) {
          event.preventDefault();
          window.history.back();
        }
      }}>
        <LogIn size={ICON_SIZE.inline} aria-hidden="true" />
        {backToDraft ? "Back to your draft" : "Browse without signing in"}
      </Link>
      {legalLead ? <p className="loginPageLegal">
        {legalLead}{" "}<Link href="/terms">terms</Link> and{" "}
        <Link href="/privacy">privacy notice</Link>.
      </p> : null}
    </footer>
  );
}
