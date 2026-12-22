import { useCallback, useEffect, useRef } from "react";

import { isQuestionEntry, questionEntryState } from "@/lib/mapSurfaceHistory";

/**
 * Gives an open question its own history entry, so Back closes the question and nothing under it.
 * Close the question with the returned function. It takes the entry away first, and `close` runs after that.
 */
export function useQuestionEntry(open: boolean, close: () => void): () => void {
  const leaving = useRef(false);
  useEffect(() => {
    if (!open) return;
    leaving.current = false;
    if (!isQuestionEntry(window.history.state)) window.history.pushState(questionEntryState(window.history.state), "");
    // The map under the question did not move, so no other history owner may answer this Back.
    const onPop = (event: PopStateEvent) => {
      event.stopImmediatePropagation();
      close();
    };
    window.addEventListener("popstate", onPop, true);
    return () => window.removeEventListener("popstate", onPop, true);
  }, [open, close]);
  return useCallback(() => {
    // A second press must not leave the map too.
    if (leaving.current) return;
    if (!isQuestionEntry(window.history.state)) { close(); return; }
    leaving.current = true;
    window.history.back();
  }, [close]);
}
