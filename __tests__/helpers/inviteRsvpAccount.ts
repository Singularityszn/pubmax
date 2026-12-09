// An invite reply needs a verified account with a claimed handle. Route tests
// stand `verifyCallerAuth` in with `testAccountVerification`, which reads the
// account a request speaks for from one test header, and give the account a
// handle in the memory profile store.

import type { CallerAuthVerification } from "@/lib/authServer";
import { memoryProfileStore } from "@/lib/profileStore";

const TEST_ACCOUNT_HEADER = "x-test-account";
const UNAVAILABLE = "auth-unavailable";

export async function testAccountVerification(request: Request): Promise<CallerAuthVerification> {
  const id = request.headers.get(TEST_ACCOUNT_HEADER);
  if (!id) return { status: "absent" };
  if (id === UNAVAILABLE) return { status: "unavailable" };
  return { status: "verified", identity: { id, email: null, createdAt: null } };
}

/** Headers for a verified account. It has no handle until `accountWithHandle` gives it one. */
export function signedInAs(userId: string): Record<string, string> {
  return { [TEST_ACCOUNT_HEADER]: userId };
}

/** Headers for a request whose sign-in check cannot answer. */
export const AUTH_UNAVAILABLE_HEADERS: Record<string, string> = { [TEST_ACCOUNT_HEADER]: UNAVAILABLE };

/** A verified account that owns `handle`. Asking twice names the same account. */
export async function accountWithHandle(handle: string): Promise<Record<string, string>> {
  const userId = `user-${handle}`;
  if ((await memoryProfileStore.getByUserId(userId))?.handle !== handle) {
    await memoryProfileStore.createOwned(handle, userId);
  }
  return signedInAs(userId);
}

type AccountModule = typeof import("@/lib/planInviteRsvpAccount.server");

/**
 * For route tests about something other than who may save: every Plan save
 * speaks for one signed-in host with a handle, `test-host` named `@test_host`,
 * or the `signedInAs` account named `@<id>`. The reply gates stay real.
 * `__tests__/planSaveAccountGate.test.ts` covers the save gate itself.
 */
export function signedInPlanSaves(original: AccountModule): AccountModule {
  return {
    ...original,
    planSaveAccount: async (request) => {
      const id = request.headers.get(TEST_ACCOUNT_HEADER);
      const userId = id ?? "test-host";
      return { account: { userId, submitterHash: original.inviteRsvpSubmitterHash(userId), displayName: id ? `@${id}` : "@test_host" } };
    },
  };
}
