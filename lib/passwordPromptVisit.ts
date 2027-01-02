// Account setup needs only the visit marker, not the optional prompt.
import { safeSessionStorage } from "@/lib/safeStorage";

/** Same-tab notify: a localStorage write raises no `storage` event here. */
export const PASSWORD_PROMPT_EVENT = "pubmax:create-password-prompt";

const ANSWERED_KEY_PREFIX = "pubmax:create-password-prompt:answered:v1:";

/** One marker per account, so a second account on a device meets its own ask. */
export function passwordPromptAnsweredKey(accountId: string): string {
  return `${ANSWERED_KEY_PREFIX}${accountId}`;
}

export function notifyPasswordPrompt(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(PASSWORD_PROMPT_EVENT));
}

// Keep the question for another visit. The account settings remain available.
export function deferPasswordPrompt(accountId: string): void {
  try {
    safeSessionStorage()?.setItem(passwordPromptAnsweredKey(accountId), "1");
  } catch {
    // A blocked storage write must never interrupt account setup.
  }
  notifyPasswordPrompt();
}
