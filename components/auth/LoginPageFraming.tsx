"use client";

import Link from "next/link";
import { LogIn } from "lucide-react";
import { useSyncExternalStore } from "react";
import { guestBrowseHref, loginPageHeadCopy } from "@/lib/loginPageFraming";
import { clearPubSave, PUB_SAVE_PARAM, readPubSave, safePubSaveReturnTo } from "@/lib/pubSaveIntent";
import { cancelPubVisit } from "@/lib/pubVisitReturn";
import { safeLocalStorage } from "@/lib/safeStorage";

function subscribe(update: () => void) {
  window.addEventListener("storage", update);
  return () => window.removeEventListener("storage", update);
}

export function useLoginHead(from: string | null, options: Parameters<typeof loginPageHeadCopy>[0]) {
  const token = pubSaveToken(from);
  const name = useSyncExternalStore(subscribe, () => {
    const choice = token ? readPubSave(safeLocalStorage()) : null;
    return choice && choice.token === token && choice.owner === null ? choice.venueName || "this pub" : null;
  }, () => null);
  return loginPageHeadCopy({ ...options, from, saveVenueName: name });
}

function pubSaveToken(from: string | null): string | null {
  const path = safePubSaveReturnTo(from);
  return path ? new URLSearchParams(path.split("?")[1]).get(PUB_SAVE_PARAM) : null;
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
