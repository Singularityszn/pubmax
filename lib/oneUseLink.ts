import { PASSWORD_RECOVERY_PATH } from "@/lib/passwordRecovery";

const EMAIL_LINK_PATH = "/auth/email-link";

/** Pages that an email opens with a one-use credential in the fragment. */
export function isOneUseLinkUrl(value: string): boolean {
  try {
    const { pathname } = new URL(value, "https://pubmaxxing.com");
    const page = pathname.replace(/\/+$/, "");
    return page === PASSWORD_RECOVERY_PATH || page === EMAIL_LINK_PATH;
  } catch { return false; }
}
