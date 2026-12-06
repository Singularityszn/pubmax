"use client";

import { useCallback, useEffect, useState } from "react";

import { useAuth } from "@/components/auth/authContext";
import { useViewerHandle } from "@/components/auth/useViewerHandle";
import { usePlanActionAccount } from "@/components/plan/usePlanActionAccount";
import { afterPress, listsHolding } from "@/components/savedpubs/venueListMembership";
import { fetchSavedForHandle, readCanonicalSaved, subscribeSavedPubs, toggleSaveDurable } from "@/lib/savedPubs";
import type { VenueKind } from "@/lib/venues";

type Membership = { key: string; savedIn: string[] | null };

/**
 * One-tap membership of a venue in the built-in lists, for the sheet's photo
 * buttons. A press is judged against what the server held before it, as in
 * SaveToListControl, so the buttons wait until that read lands. `savedIn` is
 * null while it is unknown.
 */
export function useVenueQuickLists(venueId: string, venueKind: VenueKind | undefined) {
  const { user, identityResolved } = useAuth();
  const handle = useViewerHandle() ?? "";
  const requireAccount = usePlanActionAccount();
  const key = `${venueId}\n${user?.id ?? ""}\n${handle}`;
  const [membership, setMembership] = useState<Membership>({ key, savedIn: null });
  const [read, setRead] = useState(0);
  const [busy, setBusy] = useState(false);
  const savedIn = membership.key === key ? membership.savedIn : null;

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

  const toggle = useCallback(async (listType: string) => {
    if (!requireAccount() || busy || savedIn === null) return;
    setBusy(true);
    try {
      const wanted = !savedIn.includes(listType);
      const durable = await toggleSaveDurable(handle, venueId, listType, undefined, venueKind, wanted);
      const local = handle ? [] : await readCanonicalSaved();
      const held = afterPress(Boolean(handle), savedIn, venueId, listType, wanted, durable, local);
      // The reader may have moved to another pub while the press was in flight.
      if (held) setMembership((current) => (current.key === key ? { key, savedIn: held } : current));
      else setRead((count) => count + 1);
    } finally {
      setBusy(false);
    }
  }, [busy, handle, key, requireAccount, savedIn, venueId, venueKind]);

  return { savedIn, busy, toggle };
}
