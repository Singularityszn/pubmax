"use client";

import { useCallback, useEffect, useReducer, type ReactNode } from "react";
import { useAuth } from "@/components/auth/authContext";
import { useViewerSession } from "@/components/auth/useViewerSession";
import { PubVisitContext } from "@/components/savedpubs/PubVisitContext";
import { trackEvent } from "@/lib/analytics";
import { HANDLE_CLAIM_NEXT } from "@/lib/authRedirect";
import { keepGuestPlanForSignIn, openPlanSignIn } from "@/lib/planSignIn";
import { transitionPubVisit } from "@/lib/pubVisit";
import { pendingPubVisit, preparePubVisit, takePubVisit } from "@/lib/pubVisitReturn";
import { safeLocalStorage, safeSessionStorage } from "@/lib/safeStorage";
import { WANT_TO_VISIT_LIST } from "@/lib/savedListPolicy";
import { savedListPath } from "@/lib/savedListUrl";
import { fetchSavedForHandle, saveWantToVisit, toggleSaveDurable } from "@/lib/savedPubs";

function claimHandle(next: string) {
  window.location.replace(`${HANDLE_CLAIM_NEXT}?returnTo=${encodeURIComponent(next)}`);
}

/** The shortcut and the list picker edit the same bookmark. */
export default function PubVisitProvider({ venueId, children }: { venueId: string | null; children: ReactNode }) {
  const { user, accountRevision, handle, identityResolved, identityUnavailable, retryIdentity } = useAuth();
  const { signedOut } = useViewerSession();
  const userId = user?.id;
  const owner = userId && identityResolved ? handle : null;
  const scope = `${venueId}:${accountRevision}:${owner ?? ""}`;
  const [state, dispatch] = useReducer(transitionPubVisit, { phase: "idle", scope });
  if (state.scope !== scope) dispatch({ type: "reset", scope });

  const add = useCallback(async (resumed: boolean) => {
    if (!owner || !venueId) return;
    dispatch({ type: "change", scope, wanted: true });
    const result = await saveWantToVisit(owner, venueId);
    if (result === "saved") trackEvent("pub_visit_saved", { resumed });
    dispatch(result ? { type: "confirmed", scope } : { type: "failed", scope, message: "Couldn’t confirm the save. Tap Want to visit to retry." });
  }, [owner, scope, venueId]);

  useEffect(() => {
    if (!venueId || !userId || !identityResolved) return;
    const path = window.location.pathname + window.location.search;
    const storage = safeLocalStorage();
    if (!owner) {
      if (pendingPubVisit(storage, path, userId)) claimHandle(path);
      return;
    }
    if (takePubVisit(storage, path, venueId, userId)) {
      window.history.replaceState(window.history.state, "", window.location.pathname);
      void add(true);
      return;
    }
    const controller = new AbortController();
    void fetchSavedForHandle(owner, controller.signal).then((rows) => {
      if (controller.signal.aborted) return;
      const saved = rows?.some((row) => row.venueId === venueId && row.listType === WANT_TO_VISIT_LIST);
      dispatch({ type: "read", scope, saved: saved ?? null });
    });
    return () => controller.abort();
  }, [add, identityResolved, owner, scope, userId, venueId]);

  if (!venueId) return children;
  const saved = state.phase === "changing" ? !state.wanted : state.phase !== "idle" && state.saved;
  const busy = state.phase === "changing" || (!!owner && state.phase === "idle") ||
    (!identityUnavailable && !signedOut && (!user || !identityResolved));

  async function press() {
    if (busy || !venueId) return;
    if (identityUnavailable) return retryIdentity();
    if (saved && owner) {
      dispatch({ type: "change", scope, wanted: false });
      const rows = await toggleSaveDurable(owner, venueId, WANT_TO_VISIT_LIST, undefined, "pub", false);
      dispatch(rows && !rows.some((row) => row.venueId === venueId && row.listType === WANT_TO_VISIT_LIST)
        ? { type: "confirmed", scope }
        : { type: "failed", scope, message: "Couldn’t confirm removal. Tap Want to visit to retry." });
      return;
    }
    trackEvent("pub_visit_save_requested", { account: signedOut ? "guest" : "signed_in" });
    if (owner) return add(false);
    const local = safeLocalStorage();
    const next = preparePubVisit(local, venueId, userId);
    if (!next || (signedOut && !keepGuestPlanForSignIn(local, safeSessionStorage()))) {
      dispatch({ type: "failed", scope, message: "Enable browser storage to keep this pub through sign-in." });
      return;
    }
    if (user) return claimHandle(next);
    openPlanSignIn(`/login?from=${encodeURIComponent(next)}`);
  }

  const message = identityUnavailable ? "Couldn’t check your account. Tap Want to visit to retry." :
    state.phase === "failed" ? state.message : null;
  const listHref = state.phase === "ready" && saved && owner ? savedListPath(owner, WANT_TO_VISIT_LIST) : null;
  return <PubVisitContext value={{ saved, listHref, busy, message, press }}>{children}</PubVisitContext>;
}
