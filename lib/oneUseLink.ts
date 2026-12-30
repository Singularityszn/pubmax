import { PASSWORD_RECOVERY_PATH } from "@/lib/passwordRecovery";

export const EMAIL_LINK_PATH = "/auth/email-link";

/** Pages that an email opens with a one-use credential in the fragment. */
export function isOneUseLinkUrl(value: string): boolean {
  try {
    const { pathname } = new URL(value, "https://pubmaxxing.com");
    return pathname === PASSWORD_RECOVERY_PATH || pathname === EMAIL_LINK_PATH;
  } catch { return false; }
}
