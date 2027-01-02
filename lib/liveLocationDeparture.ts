import { safeLocalStorage, safeStorageGet } from "@/lib/safeStorage";

/** Where a running share is noted (lib/liveShareMark.ts). It is here because every page loads this file, and that one only where it is used. */
export const LIVE_SHARE_MARK_KEY = "pubmax_live_share";
export const LIVE_SHARE_MARK_EVENT = "pubmax:live-share-mark";

/** Whether a share is noted here. The map asks this first, and loads its Stop control only then. */
export function liveShareNoted(): boolean {
  return Boolean(safeStorageGet(safeLocalStorage(), LIVE_SHARE_MARK_KEY));
}

export function subscribeLiveShareNoted(listener: () => void): () => void {
  window.addEventListener(LIVE_SHARE_MARK_EVENT, listener);
  window.addEventListener("storage", listener);
  return () => {
    window.removeEventListener(LIVE_SHARE_MARK_EVENT, listener);
    window.removeEventListener("storage", listener);
  };
}
/** Shares whose account left this device before their Stop went through: which Plan, and until when. */
export const LEFT_LIVE_KEY = "pubmax_live_share_left";

type StopLiveLocation = () => Promise<void>;

let stopOwned: StopLiveLocation | null = null;
let warn: (() => void) | null = null;

/** The live-location module names its own stop, and its own re-read of the warning, when it loads. */
export function onLiveLocationDeparture(stop: StopLiveLocation, left: () => void): void {
  stopOwned = stop;
  warn = left;
}

/** With no noted share there is nothing to stop, so sign-out never waits on a download. */
export async function stopLiveLocationBeforeAccountDeparture(): Promise<void> {
  if (!stopOwned && liveShareNoted()) {
    await import("@/lib/planLiveLocationShare").catch(() => undefined);
  }
  await stopOwned?.();
}

/** The account's notes are about to go. Any left here had no confirmed Stop, so the warning takes its place. */
export function warnOfLiveSharesLeft(local: Pick<Storage, "getItem" | "setItem" | "removeItem"> | null): void {
  const notes = safeStorageGet(local, LIVE_SHARE_MARK_KEY);
  if (!local || !notes) return;
  try {
    const rows = [LEFT_LIVE_KEY, LIVE_SHARE_MARK_KEY].flatMap((key) => JSON.parse(safeStorageGet(local, key) ?? "[]") as { planId: string; endsAt: string }[]);
    const left = new Map(rows.map(({ planId, endsAt }) => [planId, { planId, endsAt }]));
    const warning = JSON.stringify([...left.values()]);
    try {
      local.setItem(LEFT_LIVE_KEY, warning);
    } catch {
      // A full device has room for the warning once the longer note is gone.
      local.removeItem(LIVE_SHARE_MARK_KEY);
      local.setItem(LEFT_LIVE_KEY, warning);
    }
  } catch {
    return;
  }
  warn?.();
  window.dispatchEvent(new Event(LIVE_SHARE_MARK_EVENT));
}

/** A warning is owed, so the shell draws it now and not with its late extras. */
export function liveSharesLeftOwed(): boolean {
  return Boolean(safeStorageGet(safeLocalStorage(), LEFT_LIVE_KEY));
}
