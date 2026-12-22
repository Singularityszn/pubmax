import { useCallback, useEffect, useRef } from "react";

import { isQuestionEntry, questionEntryState } from "@/lib/mapSurfaceHistory";

/**
 * Gives an open question its own history entry, so Back closes the question and nothing under it.
 * Close the question with the returned function. It takes the entry away first, and `close` runs after that.
 */
export function useQuestionEntry(open: boolean, close: () => void): () => void {
  const leaving = useRef(false);
  const leave = useCallback(() => {
    // A second press must not leave the map too.
    if (leaving.current) return;
    leaving.current = true;
    window.history.back();
  }, []);
  useEffect(() => {
    if (open) {
      leaving.current = false;
      if (!isQuestionEntry(window.history.state)) window.history.pushState(questionEntryState(window.history.state), "");
    } else if (isQuestionEntry(window.history.state)) leave();
    const onPop = (event: PopStateEvent) => {
      leaving.current = false;
      if (open) {
        // The map under the question did not move, so no other history owner may answer this Back.
        event.stopImmediatePropagation();
        close();
      } else if (isQuestionEntry(event.state)) {
        // A reload or Forward finds the entry of a question that is gone. Left there, it takes one Back press for nothing.
        event.stopImmediatePropagation();
        leave();
      }
    };
    window.addEventListener("popstate", onPop, true);
    return () => window.removeEventListener("popstate", onPop, true);
  }, [open, close, leave]);
  return useCallback(() => {
    if (isQuestionEntry(window.history.state)) leave();
    else close();
  }, [close, leave]);
}
