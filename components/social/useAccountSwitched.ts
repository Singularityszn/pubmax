"use client";
import { useEffect, useState } from "react";

/**
 * True once a signed-in account on this page gives way to another or signs out.
 * The add link still works for the next account, but it must tap Add itself.
 */
export function useAccountSwitched(accountId: string | null, resolved: boolean): boolean {
  const [seen, setSeen] = useState({ accountId, switched: false });
  const changed = resolved && seen.accountId !== accountId;
  const switched = seen.switched || (changed && seen.accountId !== null);
  if (changed) setSeen({ accountId, switched });
  useEffect(() => {
    if (!switched) return;
    const url = new URL(window.location.href);
    url.searchParams.delete("auto");
    window.history.replaceState(window.history.state, "", url);
  }, [switched]);
  return switched;
}
