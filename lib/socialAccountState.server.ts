import "server-only";

import { headers } from "next/headers";

import {
  authReadCredentialFromHeader,
  verifyAuthReadCredential,
} from "@/lib/authReadCredential.server";
import { authResumeCookieFromHeader } from "@/lib/authSessionResume";
import { profileStore } from "@/lib/profileStore";
import type { SocialAccountState } from "@/lib/socialAccountState";

export async function readSocialAccountState(): Promise<SocialAccountState> {
  const cookie = (await headers()).get("cookie");
  const userId = verifyAuthReadCredential(authReadCredentialFromHeader(cookie));
  if (!userId) return authResumeCookieFromHeader(cookie) ? "unverified" : "signed_out";
  try {
    return (await profileStore().getByUserId(userId))?.handle ? "ready" : "needs_handle";
  } catch {
    return "unavailable";
  }
}
