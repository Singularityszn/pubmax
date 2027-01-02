"use client";

import Link from "next/link";
import type { Route } from "next";
import { createContext, useCallback, useContext, useEffect, useReducer, useState, type ReactNode } from "react";
import { useAuth } from "@/components/auth/authContext";
import { Button } from "@/components/ui/button";
import { trackEvent } from "@/lib/analytics";
import { profilePath } from "@/lib/appLink";
import { authedActionJson } from "@/lib/authedFetch";
import { readProviderAccountSignal } from "@/lib/authProviderRevision";
import { deviceAccountOwner } from "@/lib/deviceAccountIdentity";
import { isMessageVenueId, sendPubHref } from "@/lib/messageVenueId";
import { clearPubSave, PUB_SAVE_PARAM, readPubSave, type PubSave } from "@/lib/pubSaveIntent";
import { safeLocalStorage } from "@/lib/safeStorage";
import { saveTransition } from "@/lib/pubSaveReturn";
import { ensurePubSaved, subscribeSavedPubs } from "@/lib/savedPubs";
import { WANT_TO_VISIT_LIST } from "@/lib/savedListPolicy";
import { isPubVenueKind } from "@/lib/venueKindFilters";
import type { VenueKind } from "@/lib/venues";
import { nightSaveInput, type WantedDTO } from "@/lib/wanted";
import { reportPubSave } from "./usePubSaveAccount";
import "./saveToList.css";

function clearReturn(token: string) {
  const url = new URL(window.location.href);
  if (url.searchParams.get(PUB_SAVE_PARAM) !== token) return;
  url.searchParams.delete(PUB_SAVE_PARAM);
  window.history.replaceState(window.history.state, "", url);
}

async function saveForNight(handle: string, { venueId, venueName, token }: PubSave) {
  const input = nightSaveInput(venueId, venueName);
  try {
    const { response, body } = await authedActionJson<{ wanted?: WantedDTO }>("/api/wanted", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "saveForNight", handle, clientRequestId: token, ...input,
      }),
    }, { requiresIdentity: true });
    if (!response.ok || body.wanted?.venueId !== venueId || body.wanted.status !== "open") return null;
    trackEvent("wanted_created", { venueKind: input.venueKind, hasSourceUrl: false });
    return "private" as const;
  } catch { return null; }
}

type SaveFeedback = { saving: boolean; notice: ReactNode; lists?: string[] | null };
const SaveContext = createContext<SaveFeedback>({ saving: false, notice: null });

export function usePubSaveFeedback() {
  return useContext(SaveContext);
}

function usePubSaveReturn(venueId: string, kind?: VenueKind): SaveFeedback {
  const { user, handle, identityResolved } = useAuth();
  const userId = user?.id;
  const [state, dispatch] = useReducer(saveTransition, { phase: "idle" });
  const [attempt, retry] = useState(0);
  useEffect(() => {
    if (!identityResolved || !userId || !handle) return;
    const url = new URL(window.location.href);
    const tokens = url.searchParams.getAll(PUB_SAVE_PARAM);
    const token = tokens[0];
    if (!token || tokens.length !== 1) return;
    const selected = url.searchParams.getAll("sel");
    if (url.pathname !== "/pubs/" + venueId && (selected.length !== 1 || selected[0] !== venueId)) return;
    const storage = safeLocalStorage();
    const signal = readProviderAccountSignal();
    const currentAccount = () => !signal.aborted && deviceAccountOwner(storage) === userId;
    let active = true;
    void Promise.resolve().then(async () => {
      if (!active || signal.aborted) return;
      const choice = readPubSave(storage);
      if (choice?.token !== token || choice.owner !== userId || choice.venueId !== venueId || !currentAccount()) {
        clearReturn(token);
        dispatch({ missing: { venueId, owner: userId } });
        return;
      }
      dispatch({ start: choice });
      if (!attempt) trackEvent("pub_save_resumed");
      const result = choice.listType === null
        ? await saveForNight(handle, choice)
        : await ensurePubSaved({ handle, venueId, listType: choice.listType, kind }, signal, currentAccount);
      if (!currentAccount()) {
        if (active) dispatch("dismiss");
        return;
      }
      if (result) clearPubSave(storage, token);
      reportPubSave(Boolean(result));
      if (!active) return;
      if (result) clearReturn(token);
      dispatch({ result, token });
    });
    return () => { active = false; };
  }, [attempt, handle, identityResolved, kind, userId, venueId]);

  const dismiss = useCallback(() => {
    if (state.phase === "failed") {
      clearPubSave(safeLocalStorage(), state.choice.token);
      clearReturn(state.choice.token);
    }
    dispatch("dismiss");
  }, [state]);

  useEffect(() => {
    if (state.phase !== "idle" && state.phase !== "saving") return subscribeSavedPubs(dismiss);
  }, [dismiss, state.phase]);

  if (state.phase === "idle") return { saving: false, notice: null };
  if (state.choice.venueId !== venueId || state.choice.owner !== userId || !handle) {
    dispatch("dismiss");
    return { saving: false, notice: null };
  }
  if (state.phase === "missing") {
    return {
      saving: false,
      notice: <div className="pubSaveReceipt" role="status">Choose a list to save this pub.</div>,
    };
  }
  const { listType } = state.choice;
  // The same words and button as a bookmark made while signed in.
  const share = listType === WANT_TO_VISIT_LIST && isPubVenueKind(kind) && isMessageVenueId(venueId);
  const href = share ? sendPubHref(venueId) : (profilePath(handle) + (listType === null ? "#wanted" : "#saved-pubs")) as Route;
  const saving = state.phase === "saving";
  return {
    saving,
    lists: state.phase === "saved" ? state.lists : null,
    notice: (
      <div className="pubSaveReceipt" role="status">
        {saving ? "Saving…" : state.phase === "saved" ? (
          <>
            <span>{share ? "Saved for later" : listType === null ? "Saved." : `Saved to ${listType}`}</span>
            <Button asChild variant="secondary" size="sm">
              <Link<string> href={href} prefetch={false}>{share ? "Share with friends" : "View list"}</Link>
            </Button>
          </>
        ) : (
          <>
            <span>Couldn&apos;t save. Try again.</span>
            <Button variant="ghost" size="sm" onClick={dismiss}>Dismiss</Button>
            <Button variant="secondary" size="sm" onClick={() => retry(n => n + 1)}>Try again</Button>
          </>
        )}
      </div>
    ),
  };
}

export default function PubSaveReturn({ venueId, kind, children, noticeInHeader }: {
  venueId: string;
  kind?: VenueKind;
  children?: ReactNode;
  noticeInHeader?: boolean;
}) {
  const feedback = usePubSaveReturn(venueId, kind);
  return (
    <SaveContext.Provider value={feedback}>
      {children}
      {noticeInHeader ? null : feedback.notice}
    </SaveContext.Provider>
  );
}
