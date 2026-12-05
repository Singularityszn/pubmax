import "server-only";

import { isAdultDateOfBirth } from "@/lib/adultGate";
import { privateIdentityStore } from "@/lib/privateIdentityStore";
import { publicApiError } from "@/lib/apiError";

const PAL_UNDER_18_REFUSAL =
  "The date of birth on your account is under 18, so a Pub Pal is not open to you.";

/**
 * Did this account tell us a date of birth under 18? An account with no stored
 * date is not refused here. A failed read throws, so a gate fails closed.
 */
async function accountDateOfBirthIsMinor(userId: string): Promise<boolean> {
  const dateOfBirth = (await privateIdentityStore().read(userId))?.dateOfBirth?.trim() ?? "";
  return dateOfBirth !== "" && !isAdultDateOfBirth(dateOfBirth);
}

/**
 * True when the stored date of birth is under 18 or cannot be read.
 * Chat and voice offers must require false. The chat and voice routes enforce
 * the same stored-date rule through palUnder18Refusal.
 */
export async function accountUnder18ForPal(userId: string): Promise<boolean> {
  try {
    return await accountDateOfBirthIsMinor(userId);
  } catch {
    return true;
  }
}

/** The Pal chat and voice door for an account whose stored date of birth says under 18. */
export async function palUnder18Refusal(userId: string): Promise<Response | null> {
  try {
    if (!await accountDateOfBirthIsMinor(userId)) return null;
  } catch {
    return publicApiError("Pub Pal is temporarily unavailable.", "PUB_PAL_STORE_UNAVAILABLE", 503, { retryable: true });
  }
  return publicApiError(PAL_UNDER_18_REFUSAL, "PUB_PAL_UNDER_18", 403);
}
