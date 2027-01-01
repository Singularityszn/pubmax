import { useCallback, useEffect, useRef } from "react";

import { dialogEntryDepth, dialogEntryState, readEntriesAboveRoot } from "@/lib/mapSurfaceHistory";

type Dialog = { close: () => void };

/** The open dialogs, oldest first. Each one holds the history entry of its depth. */
const dialogs: Dialog[] = [];
/** The place under each entry, so a Back that goes further still reaches its owner. A dialog that replaces another keeps its entry. */
const under: string[] = [];
/** A Back this module asked for: to close a dialog, after one closed, or to step off an entry whose dialog is gone. */
let leaving: "closing" | "closed" | "stale" | null = null;
let syncing = false;
let following = false;
let listening = false;

function place(state: unknown): string {
  return `${window.location.pathname} ${readEntriesAboveRoot(state)}`;
}

/** Brings the history entries in line with the open dialogs. */
function sync(closed: boolean) {
  if (leaving) return;
  const followed = following;
  following = false;
  if (followed && closed) return;
  const extra = dialogEntryDepth(window.history.state) - dialogs.length;
  if (extra > 0) {
    leaving = closed ? "closed" : "stale";
    window.history.go(-extra);
    return;
  }
  for (let depth = dialogs.length + extra; depth < dialogs.length; depth += 1) {
    under[depth] = place(window.history.state);
    window.history.pushState(dialogEntryState(window.history.state), "");
  }
}

/** Waits for the commit to end, so a dialog that takes the place of another keeps its entry. */
function syncSoon(closed: boolean) {
  if (syncing) return;
  syncing = true;
  queueMicrotask(() => {
    syncing = false;
    sync(closed);
  });
}

function onPop(event: PopStateEvent) {
  const asked = leaving;
  leaving = null;
  const depth = dialogEntryDepth(event.state);
  if (depth > dialogs.length) {
    // A reload or Forward finds the entry of a dialog that is gone. Left there, it takes one Back press for nothing.
    event.stopImmediatePropagation();
    // A page that mounts on this entry can ask for the Back before the event gets here.
    if (asked === "stale") leaving = asked;
    else sync(false);
    return;
  }
  if (asked === "closed" || (asked === "closing" && depth === dialogs.length)) {
    // The page under the dialog did not move, so no other history owner may answer this Back.
    event.stopImmediatePropagation();
    sync(false);
    return;
  }
  const closing = dialogs.splice(depth);
  if (closing.length > 0 && under[depth] === place(event.state)) event.stopImmediatePropagation();
  for (const dialog of closing.reverse()) dialog.close();
}

/** Call this when a link closes its dialog. A Back for the entry would undo the link, so a later Back steps over it. */
export function followLinkFromDialog() {
  following = true;
}

/**
 * Gives an open dialog its own history entry, so Back closes the dialog and nothing under it.
 * Close the dialog with the returned function. It takes the entry away first, and `close` runs after that.
 */
export function useDialogEntry(open: boolean, close: () => void): () => void {
  const closeRef = useRef(close);
  const own = useRef<Dialog | null>(null);
  useEffect(() => { closeRef.current = close; }, [close]);
  useEffect(() => {
    if (!listening) window.addEventListener("popstate", onPop, true);
    listening = true;
    if (!open) { syncSoon(false); return; }
    const dialog: Dialog = { close: () => closeRef.current() };
    own.current = dialog;
    dialogs.push(dialog);
    syncSoon(false);
    return () => {
      own.current = null;
      const held = dialogs.indexOf(dialog);
      if (held >= 0) dialogs.splice(held, 1);
      syncSoon(held >= 0);
    };
  }, [open]);
  return useCallback(() => {
    const dialog = own.current;
    // A second press must not leave the page too.
    if (leaving) return;
    if (dialog && dialogs.at(-1) === dialog && dialogEntryDepth(window.history.state) === dialogs.length) {
      leaving = "closing";
      window.history.back();
    } else if (dialog || !open) closeRef.current();
  }, [open]);
}
