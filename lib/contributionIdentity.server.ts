import "server-only";

import { AUTH_ACCOUNT_BANNED_MESSAGE } from "@/lib/authAccountBan";
import { verifyCallerAuth } from "@/lib/authServer";
import {
  CONTRIBUTION_HANDLE_REFUSAL,
  type ContributionGateStatus,
} from "@/lib/contributionGateStatus";
import { identityHandleStore } from "@/lib/identityHandleStore";
import { profileStore } from "@/lib/profileStore";

export { CONTRIBUTION_HANDLE_REFUSAL } from "@/lib/contributionGateStatus";

export type ContributionIdentityResolution =
  | {
      ok: true;
      accountId: string;
      actor: string;
      handle: string;
    }
  | {
      ok: false;
      accountId?: string;
      body: {
        status?: ContributionGateStatus;
        code?: "AUTH_VERIFICATION_UNAVAILABLE" | "ACCOUNT_BANNED";
        error: string;
        retryable?: true;
      };
      httpStatus: 401 | 403 | 409 | 503;
    };

export async function resolveContributionIdentity(
  request: Request,
): Promise<ContributionIdentityResolution> {
  const verification = await verifyCallerAuth(request);
  if (
    verification.status === "absent" ||
    verification.status === "invalid"
  ) {
    return {
      ok: false,
      body: { status: "sign_in_required", error: "Sign in to contribute." },
      httpStatus: 401,
    };
  }
  if (verification.status === "unavailable") {
    return {
      ok: false,
      body: {
        code: "AUTH_VERIFICATION_UNAVAILABLE",
        error: "Sign-in verification is unavailable right now. Try again.",
        retryable: true,
      },
      httpStatus: 503,
    };
  }
  if (verification.status === "banned") {
    return {
      ok: false,
      body: {
        code: "ACCOUNT_BANNED",
        error: AUTH_ACCOUNT_BANNED_MESSAGE,
      },
      httpStatus: 403,
    };
  }
  const userId = verification.identity.id;
  try {
    const profile = await profileStore().getByUserId(userId);
    if (!profile) {
      return {
        ok: false,
        accountId: userId,
        body: {
          status: "onboarding_required",
          error: CONTRIBUTION_HANDLE_REFUSAL,
        },
        httpStatus: 409,
      };
    }
    const handleResolution = await identityHandleStore().resolve(profile.handle);
    const handle =
      handleResolution?.profileId === profile.id
        ? handleResolution.currentHandle
        : profile.handle;
    return {
      ok: true,
      accountId: userId,
      actor: `profile:${profile.id}`,
      handle,
    };
  } catch {
    return {
      ok: false,
      accountId: userId,
      body: { error: "Contribution identity is unavailable right now." },
      httpStatus: 503,
    };
  }
}
