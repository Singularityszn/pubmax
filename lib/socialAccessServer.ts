import "server-only";

import type { ContributionDoorStatus } from "@/lib/contributionGateStatus";
import {
  authReadCredentialFromHeader,
  verifyAuthReadCredential,
} from "@/lib/authReadCredential.server";
import { verifyCallerAuth } from "@/lib/authServer";
import { asRecord } from "@/lib/isRecord";
import {
  decideFriendsLaunchSocialAccess,
  type SocialAccessState,
  type SocialProductAccount,
} from "@/lib/socialAccess";
import {
  isSocialFriendsLaunchEnabled,
  SOCIAL_FRIENDS_LAUNCH_ENV,
} from "@/lib/socialLaunch";
import type { SocialPostActor } from "@/lib/socialPostStore";
import { requireSupabaseAdmin } from "@/lib/supabase";

type SupabaseSessionVerification =
  | { status: "absent" }
  | { status: "unavailable" }
  | { status: "verified"; userId: string };

type FriendsLaunchAccessRecord = {
  account: SocialProductAccount | null;
  profile: { id: string; handle: string } | null;
};

type ProvisionStoreResult =
  | { ok: true; productAccountId: string; provisioned: boolean }
  | {
      ok: false;
      reason:
        | "profile_not_claimed"
        | "ownership_conflict"
        | "invalid"
        | "storage";
    };

export type SocialAccessServerDependencies = {
  friendsLaunchEnabled: boolean;
  verifySupabaseSession: (request?: Request) => Promise<SupabaseSessionVerification>;
  readFriendsLaunchAccess: (supabaseUserId: string) => Promise<FriendsLaunchAccessRecord>;
};

export type SocialAccessResolution =
  | {
      available: true;
      state: Exclude<SocialAccessState, "verified">;
      gate?: ContributionDoorStatus;
    }
  | { available: true; state: "verified"; actor: SocialPostActor }
  | {
      available: false;
      state: "preview";
      code: "SOCIAL_ACCESS_UNAVAILABLE";
      error: string;
      retryable: true;
    };

// An <img> request carries no bearer. This lane authenticates it by the
// signed read credential instead: /api/auth/session mints the credential when
// it verifies the session, and verifying the HMAC here never touches GoTrue.
// That is the whole point — the resume cookie's refresh token and the
// browser's stored token are one chain, and a lane that spent the cookie's
// copy could not write the successor back, so two owners spent one token and
// GoTrue's reuse rule could revoke the session (#3114). Now the refresh token
// has exactly one owner, and ambient reads borrow a proof, not the token.
//
// THE COOKIE IS AN AMBIENT CREDENTIAL, SO IT ONLY READS. The browser attaches
// it to every same-site request, and a minted credential outlives a revocation
// by its remaining TTL. The lane exists for GET media an `<img>` asks for, so
// a write (post, comment, cheer, crew, ranking, tag) must carry a bearer that
// GoTrue checks on every request (October 2026 security audit).
const RESUME_COOKIE_METHODS: ReadonlySet<string> = new Set(["GET", "HEAD"]);

async function verifySupabaseSessionFromRequest(
  request?: Request,
): Promise<SupabaseSessionVerification> {
  if (!request) return { status: "absent" };
  const bearer = await verifyCallerAuth(request);
  if (bearer.status === "verified") {
    return { status: "verified", userId: bearer.identity.id };
  }
  if (bearer.status === "unavailable") return { status: "unavailable" };
  if (!RESUME_COOKIE_METHODS.has(request.method.toUpperCase())) {
    return { status: "absent" };
  }
  // A bearer GoTrue has just called banned outranks an ambient credential
  // minted before the ban.
  if (bearer.status === "banned") return { status: "absent" };

  const credential = authReadCredentialFromHeader(request.headers.get("cookie"));
  if (!credential) return { status: "absent" };
  const userId = verifyAuthReadCredential(credential);
  return userId ? { status: "verified", userId } : { status: "absent" };
}

async function provisionSocialAccount(
  supabaseUserId: string,
): Promise<ProvisionStoreResult> {
  try {
    const { data, error } = await requireSupabaseAdmin().rpc(
      "provision_social_product_account",
      { p_supabase_user_id: supabaseUserId },
    );
    if (error) return { ok: false, reason: "storage" };
    const result = asRecord(Array.isArray(data) ? data[0] : data);
    if (result?.ok === true && typeof result.product_account_id === "string") {
      return {
        ok: true,
        productAccountId: result.product_account_id,
        provisioned: result.provisioned === true,
      };
    }
    return {
      ok: false,
      reason:
        result?.code === "profile_not_claimed"
          ? "profile_not_claimed"
          : result?.code === "ownership_conflict"
            ? "ownership_conflict"
            : result?.code === "invalid"
              ? "invalid"
              : "storage",
    };
  } catch {
    return { ok: false, reason: "storage" };
  }
}

// Null sends the caller to provisioning, which answers every case but a complete match.
// A failed read throws, so an outage never reads as "no account".
async function readExistingAccess(
  supabaseUserId: string,
): Promise<FriendsLaunchAccessRecord | null> {
  const { data, error } = await requireSupabaseAdmin()
    .from("private_social_accounts")
    .select(
      "id,clerk_user_id,supabase_user_id,ownership_state,profile:profiles!private_social_accounts_profile_id_fkey(id,handle,user_id)",
    )
    .eq("supabase_user_id", supabaseUserId)
    .limit(1)
    // A retried GET would hold the 503 back for seven seconds.
    .retry(false);
  if (error) throw new Error(error.message);
  const account = asRecord((data ?? [])[0]);
  const profile = asRecord(account?.profile);
  if (
    typeof account?.id !== "string" ||
    typeof account.clerk_user_id !== "string" ||
    account.supabase_user_id !== supabaseUserId ||
    (account.ownership_state !== "active" && account.ownership_state !== "suspended") ||
    typeof profile?.id !== "string" ||
    profile.user_id !== supabaseUserId ||
    typeof profile.handle !== "string" ||
    !profile.handle.trim()
  ) {
    return null;
  }
  return {
    account: { id: account.id, ownershipState: account.ownership_state },
    profile: { id: profile.id, handle: profile.handle.trim() },
  };
}

async function readFriendsLaunchAccess(
  supabaseUserId: string,
): Promise<FriendsLaunchAccessRecord> {
  const existing = await readExistingAccess(supabaseUserId);
  if (existing) return existing;

  const provision = await provisionSocialAccount(supabaseUserId);
  if (!provision.ok) {
    if (provision.reason === "profile_not_claimed") {
      return { account: null, profile: null };
    }
    throw new Error("Invalid Social friends-launch account state.");
  }

  const admin = requireSupabaseAdmin();
  const { data: accountRows, error: accountError } = await admin
    .from("private_social_accounts")
    .select("id,clerk_user_id,profile_id,ownership_state")
    .eq("id", provision.productAccountId)
    .limit(1);
  if (accountError) throw new Error(accountError.message);
  const accountRow = asRecord((accountRows ?? [])[0]);
  if (
    !accountRow ||
    typeof accountRow.id !== "string" ||
    typeof accountRow.profile_id !== "string" ||
    typeof accountRow.clerk_user_id !== "string" ||
    !["active", "suspended"].includes(String(accountRow.ownership_state))
  ) {
    throw new Error("Invalid Social account state.");
  }

  const account: SocialProductAccount = {
    id: accountRow.id,
    ownershipState:
      accountRow.ownership_state === "suspended" ? "suspended" : "active",
  };

  const { data: profileRows, error: profileError } = await admin
    .from("profiles")
    .select("id,handle,user_id")
    .eq("id", accountRow.profile_id)
    .limit(1);
  if (profileError) throw new Error(profileError.message);
  const profileRow = asRecord((profileRows ?? [])[0]);
  if (
    !profileRow ||
    profileRow.id !== accountRow.profile_id ||
    profileRow.user_id !== supabaseUserId ||
    typeof profileRow.handle !== "string" ||
    !profileRow.handle.trim()
  ) {
    throw new Error("Invalid Social profile ownership state.");
  }
  const profile = {
    id: profileRow.id as string,
    handle: profileRow.handle.trim(),
  };

  return { account, profile };
}

function readDefaultDependencies(): SocialAccessServerDependencies {
  return {
    friendsLaunchEnabled: isSocialFriendsLaunchEnabled(
      process.env[SOCIAL_FRIENDS_LAUNCH_ENV],
    ),
    verifySupabaseSession: verifySupabaseSessionFromRequest,
    readFriendsLaunchAccess,
  };
}

function unavailableAccess(): SocialAccessResolution {
  return {
    available: false,
    state: "preview",
    code: "SOCIAL_ACCESS_UNAVAILABLE",
    error: "Social access checks are unavailable right now.",
    retryable: true,
  };
}

export async function resolveSocialAccess(
  request?: Request,
  dependencies?: SocialAccessServerDependencies,
): Promise<SocialAccessResolution> {
  return (await resolveSocialAccessFor(request, dependencies)).access;
}

// The resolution plus, when the state is verified, the auth user id the
// session verified. That id stays on the server: the access route hands the
// resolution to the browser, and its shape does not change.
async function resolveSocialAccessFor(
  request?: Request,
  dependencies?: SocialAccessServerDependencies,
): Promise<{ access: SocialAccessResolution; authUserId: string | null }> {
  const deps = dependencies ?? readDefaultDependencies();
  const without = (access: SocialAccessResolution) => ({ access, authUserId: null });
  if (!deps.friendsLaunchEnabled) return without({ available: true, state: "preview" });
  const supabase = await deps.verifySupabaseSession(request);
  if (supabase.status === "unavailable") return without(unavailableAccess());
  if (supabase.status === "absent") {
    return without({ available: true, state: "sign_in_required" });
  }
  try {
    const { account, profile } =
      await deps.readFriendsLaunchAccess(supabase.userId);
    const state = decideFriendsLaunchSocialAccess({
      friendsLaunchEnabled: deps.friendsLaunchEnabled,
      supabaseUserId: supabase.userId,
      claimedHandle: profile?.handle ?? null,
      ownershipState: account?.ownershipState ?? null,
    });
    if (state === "verified") {
      if (!account || !profile || account.id === "" || profile.id === "" || profile.handle === "") {
        return without(unavailableAccess());
      }
      return {
        access: {
          available: true,
          state,
          actor: { accountId: account.id, profileId: profile.id, handle: profile.handle },
        },
        authUserId: supabase.userId,
      };
    }
    return without({
      available: true,
      state,
      ...(state === "onboarding_required" ? { gate: "onboarding_required" } : {}),
    });
  } catch {
    return without(unavailableAccess());
  }
}

export type VerifiedSocialActorResolution =
  | {
      ok: true;
      actor: SocialPostActor;
      /**
       * The auth user id this session verified (`profiles.user_id`). It is a
       * different domain from `actor.accountId`, the private Social account
       * record's own id, which provisioning gives a UUID of its own. A check
       * that reads the auth owner, such as handle ownership through
       * `identityHandleStore().ownedHandle`, takes this one.
       */
      authUserId: string;
    }
  | {
      ok: false;
      status: 401 | 403 | 503;
      code:
        | "SOCIAL_SIGN_IN_REQUIRED"
        | "SOCIAL_ONBOARDING_REQUIRED"
        | "SOCIAL_ACCOUNT_SUSPENDED"
        | "SOCIAL_ACCESS_UNAVAILABLE";
      error: string;
      retryable?: true;
      gate?: ContributionDoorStatus;
    };

export async function requireVerifiedSocialActor(
  request?: Request,
  dependencies?: SocialAccessServerDependencies,
): Promise<VerifiedSocialActorResolution> {
  const deps = dependencies ?? readDefaultDependencies();
  const { access, authUserId } = await resolveSocialAccessFor(request, deps);
  if (!access.available) {
    return {
      ok: false,
      status: 503,
      code: access.code,
      error: access.error,
      retryable: true,
    };
  }
  if (access.state === "verified" && authUserId) {
    return { ok: true, actor: access.actor, authUserId };
  }
  if (access.state === "verified") {
    return {
      ok: false,
      status: 503,
      code: "SOCIAL_ACCESS_UNAVAILABLE",
      error: "Social access checks are unavailable right now.",
      retryable: true,
    };
  }
  if (access.state === "preview") {
    return { ok: false, status: 503, code: "SOCIAL_ACCESS_UNAVAILABLE", error: "Social is not open yet." };
  }
  if (access.state === "sign_in_required") {
    return { ok: false, status: 401, code: "SOCIAL_SIGN_IN_REQUIRED", error: "Sign in to use Social." };
  }
  if (access.state === "suspended") {
    return { ok: false, status: 403, code: "SOCIAL_ACCOUNT_SUSPENDED", error: "Social access is suspended." };
  }
  return {
    ok: false,
    status: 403,
    code: "SOCIAL_ONBOARDING_REQUIRED",
    error: "Choose a handle to use Social.",
    gate: access.gate,
  };
}

// Viewing a listing must never provision a Social account.
export function existingSocialActor(request: Request): Promise<VerifiedSocialActorResolution> {
  return requireVerifiedSocialActor(request, {
    ...readDefaultDependencies(),
    readFriendsLaunchAccess: async (id) => await readExistingAccess(id) ?? { account: null, profile: null },
  });
}

export async function socialAccountVerified(
  userId: string,
  dependencies: SocialAccessServerDependencies = readDefaultDependencies(),
): Promise<boolean> {
  const access = await requireVerifiedSocialActor(undefined, {
    ...dependencies,
    verifySupabaseSession: async () => ({ status: "verified", userId }),
  });
  return access.ok && access.authUserId === userId;
}
