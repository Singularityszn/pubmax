import { safeLocalStorage } from "@/lib/safeStorage";

/**
 * A guest left the first run to join. Provider sign-in and emailed links replace
 * the document, so only storage every tab shares can carry this to the way back.
 */
const PENDING_KEY = "pubmax:first-run-join:v1";

export function rememberFirstRunJoin(): void {
  try {
    safeLocalStorage()?.setItem(PENDING_KEY, "1");
  } catch {
    // Without storage the first run is offered once more.
  }
}

/** Call once an account is signed in. Ends the first run that account was made from. */
export async function finishFirstRunJoin(): Promise<void> {
  try {
    const store = safeLocalStorage();
    if (store?.getItem(PENDING_KEY) !== "1") return;
    const { finishFirstRun } = await import("@/lib/nativeFirstRun");
    finishFirstRun();
    store.removeItem(PENDING_KEY);
  } catch {
    // The mark stays, so the next page tries again.
  }
}
