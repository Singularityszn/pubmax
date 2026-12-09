import "server-only";

import { headers } from "next/headers";

import {
  authReadCredentialFromHeader,
  verifyAuthReadCredential,
} from "@/lib/authReadCredential.server";
import { isProfileAccountWithdrawn } from "@/lib/accountPublicAccess.server";
import {
  __seedMemoryOwnedProfile,
  isProfileTombstoned,
  memoryProfileStore,
  profileStore,
} from "@/lib/profileStore";
import { seedE2eClaimProfile } from "@/lib/socialE2eProfileFixture";
import type { SocialAccountState } from "@/lib/socialAccountState";

export async function readSocialAccountState(): Promise<SocialAccountState> {
  const cookie = (await headers()).get("cookie");
  const userId = verifyAuthReadCredential(authReadCredentialFromHeader(cookie));
  if (!userId) return "signed_out";
  try {
    const store = profileStore();
    let profile = await store.getByUserId(userId);
    if (!profile) {
      seedE2eClaimProfile(userId, store === memoryProfileStore, __seedMemoryOwnedProfile);
      profile = await store.getByUserId(userId);
    }
    if (isProfileTombstoned(profile)) return "signed_out";
    if (!profile?.handle) return "needs_handle";
    return (await isProfileAccountWithdrawn(profile)) ? "suspended" : "ready";
  } catch {
    return "unavailable";
  }
}
