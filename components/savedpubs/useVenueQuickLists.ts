"use client";

import { useCallback, useEffect, useState } from "react";

import { useAuth } from "@/components/auth/authContext";
import { useViewerHandle } from "@/components/auth/useViewerHandle";
import { reportPubSave, usePubSaveAccount } from "./usePubSaveAccount";
import { afterPress, listsHolding } from "@/components/savedpubs/venueListMembership";
import { fetchSavedForHandle, readCanonicalSaved, subscribeSavedPubs, toggleSaveDurable } from "@/lib/savedPubs";
import { WANT_TO_VISIT_LIST } from "@/lib/savedListPolicy";
import { isPubVenueKind } from "@/lib/venueKindFilters";
import { isMessageVenueId, sendPubHref } from "@/lib/messageVenueId";
import type { VenueKind } from "@/lib/venues";

type Membership = { key: string; savedIn: string[] | null };

/**
 * One-tap membership of a venue in the built-in lists, for the sheet's photo
 * buttons. A press is judged against what the server held before it, as in
 * SaveToListControl, so the buttons wait until that read lands. `savedIn` is
 * null while it is unknown.
 */
export function useVenueQuickLists(venueId: string, venueKind: VenueKind | undefined, venueName: string, confirmed?: string[] | null) {
  const { user, identityResolved, identityUnavailable, retryIdentity } = useAuth();
  const handle = useViewerHandle() ?? "";
  const key = `${venueId}\n${user?.id ?? ""}\n${handle}`;
  const [membership, setMembership] = useState<Membership | null>(null);
  const [read, setRead] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ key: string; text: string; saved?: true } | null>(null);
  const inform = useCallback((text: string) => setNotice({ key, text }), [key]);
  const requireAccount = usePubSaveAccount(venueId, venueName, inform);
  const savedIn = confirmed ?? (membership?.key === key ? membership.savedIn : null);

  useEffect(() => {
    if (!identityResolved) return;
    let live = true;
    const h = handle.trim();
    void (h ? fetchSavedForHandle(h) : readCanonicalSaved()).then((rows) => {
      if (live) setMembership({ key, savedIn: rows ? listsHolding(venueId, rows) : null });
    });
    return () => {
      live = false;
    };
  }, [identityResolved, handle, key, venueId, read]);

  // Save to list on the same sheet writes the same lists, so read again.
  useEffect(() => subscribeSavedPubs(() => setRead((count) => count + 1)), []);

  /** True when the press put the pub in the list. */
  const toggle = useCallback(async (listType: string): Promise<boolean> => {
    if (busy || savedIn === null) return false;
    const wanted = !savedIn.includes(listType);
    if (!requireAccount(listType, wanted)) return false;
    setNotice(null);
    setBusy(true);
    try {
      const durable = await toggleSaveDurable(handle, venueId, listType, undefined, venueKind, wanted);
      const local = handle ? [] : await readCanonicalSaved();
      const held = afterPress(Boolean(handle), savedIn, venueId, listType, wanted, durable, local);
      // The reader may have moved to another pub while the press was in flight.
      if (held) setMembership((current) => (current?.key === key ? { key, savedIn: held } : current));
      else {
        inform("Couldn't save. Check your list and try again.");
        setRead((count) => count + 1);
      }
      if (handle && wanted) reportPubSave(Boolean(held));
      if (handle && wanted && listType === WANT_TO_VISIT_LIST && held?.includes(listType)) {
        setNotice({ key, text: "Saved to Want to visit.", saved: true });
      }
      return wanted && Boolean(held?.includes(listType));
    } finally {
      setBusy(false);
    }
  }, [busy, handle, inform, key, requireAccount, savedIn, venueId, venueKind]);

  const retry = identityUnavailable ? retryIdentity
    : membership?.key === key && savedIn === null ? () => setRead(count => count + 1) : null;
  const current = notice?.key === key && (!notice.saved || savedIn?.includes(WANT_TO_VISIT_LIST)) ? notice : null;
  const shareHref = current?.saved && isPubVenueKind(venueKind) && isMessageVenueId(venueId)
    ? sendPubHref(venueId) : null;
  return { savedIn, busy, toggle, retry, notice: current?.text ?? null, shareHref };
}
