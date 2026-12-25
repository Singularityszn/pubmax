import "server-only";

// Collect object keys before account deletion clears the rows that name them.

import { type AccountDeletionOutcome } from "@/lib/accountDeletion";
import {
  MAX_OWNED_OBJECTS,
  ownedObjectFolders,
  ownedObjectKeysFromRows,
  removalBatches,
} from "@/lib/accountOwnedObjects";
import { type AppleRevokeResult, revokeAppleToken } from "@/lib/appleSignInRevocation.server";
import type { AppleToken } from "@/lib/appleSignInToken";
import { log } from "@/lib/log";
import { pendingPlanRecapStore } from "@/lib/pendingPlanRecapStore";
import { profileStore } from "@/lib/profileStore";
import { socialStoryStorageKey } from "@/lib/socialStories";
import { isMissingTableSchema } from "@/lib/storeBackend";
import { requireSupabaseAdmin, STORAGE_BUCKET } from "@/lib/supabase";

/** Page size for Storage listings and Social media key reads. */
const LIST_PAGE = 1000;

/** The most crews one deletion's release sweep processes. */
const CREW_RELEASE_LIMIT = 20;

type CrewReleaseAnswer = { crews: number; released: number };

const isCount = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0;

/** The sweep's answer, or a throw when it is not one the release would give. */
function crewReleaseAnswer(answer: unknown): CrewReleaseAnswer {
  const candidate = (answer ?? {}) as { ok?: unknown; crews?: unknown; released?: unknown };
  if (candidate.ok !== true || !isCount(candidate.crews) || !isCount(candidate.released)) {
    throw new Error("crew release gave an unexpected answer");
  }
  return { crews: candidate.crews, released: candidate.released };
}

/**
 * Codes and messages GoTrue answers with when the account is already gone.
 *
 * A second DELETE is not a failure. The browser that sent the first one may
 * never have seen its answer, and telling somebody their deleted account is
 * still here is worse than saying nothing.
 */
const ALREADY_GONE_CODES = new Set(["user_not_found", "not_found"]);

function isAlreadyGone(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const candidate = error as { status?: unknown; code?: unknown; message?: unknown };
  if (candidate.status === 404) return true;
  if (typeof candidate.code === "string" && ALREADY_GONE_CODES.has(candidate.code)) {
    return true;
  }
  return (
    typeof candidate.message === "string"
    && /user not found/i.test(candidate.message)
  );
}

const AUTH_DELETE_TRIES = 3;

/**
 * GoTrue answers 500 when its database refused the delete, for example after a
 * deadlock with a crew member's open plan. The whole delete rolled back, so it is
 * safe to ask again. The person's photos are already gone, so stopping here
 * would leave them half deleted.
 */
function isAuthDatabaseError(error: unknown): boolean {
  return !!error && typeof error === "object" && (error as { status?: unknown }).status === 500 && !isAlreadyGone(error);
}

/**
 * PostgREST's undefined-column answer, for the one read that asks for a column
 * migration `0151` adds. A deploy that lands before the migration must still
 * delete accounts.
 */
function isMissingSenderProfileColumn(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const candidate = error as { code?: unknown; message?: unknown };
  if (candidate.code === "42703") return true;
  return (
    typeof candidate.message === "string"
    && /sender_profile_id/.test(candidate.message)
    && /does not exist|schema cache/i.test(candidate.message)
  );
}

function failureReason(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (error && typeof error === "object") {
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string") return message;
  }
  return "unknown";
}

/**
 * Everything the delete reaches for, as one seam.
 *
 * The default is the Supabase admin client; a test hands in a fake bucket and
 * a fake auth. Nothing here is a second cleanup pass over what the trigger
 * owns: these are the reads that find the OBJECTS, and the one write that
 * removes them.
 */
export type AccountDeletionDeps = {
  /** The account's profile, or null for an account that never claimed one. */
  profileForUser(userId: string): Promise<{ id: string; handle: string } | null>;
  /** Every object key under a bucket folder, walked recursively. Throws on a read it could not run. */
  listObjectKeys(folder: string): Promise<string[]>;
  /** The serving keys of the wall photos this profile authored. Throws on a read it could not run. */
  wallPhotoKeys(profileId: string): Promise<string[]>;
  /**
   * The serving keys of the photos this account sent in messages, by PROFILE
   * and by current handle. Throws on a read it could not run.
   *
   * Profile identity survives handle changes. The current-handle fallback
   * covers legacy messages with no `sender_profile_id` from migration `0151`.
   */
  messagePhotoKeys(profileId: string, handle: string): Promise<string[]>;
  /**
   * All Social photo and video keys, including staged uploads and first photos.
   * Reads use ordered pages because the hosted API caps each response at 1,000 rows.
   * Throws on a read it could not run, before any account deletion starts.
   */
  socialMediaKeys(profileId: string): Promise<string[]>;
  evidenceCoverKeys(profileId: string): Promise<string[]>;
  /** The cover photos of the Plans this account hosts. Empty before migration 0310. Throws on a read it could not run. */
  planCoverKeys(userId: string): Promise<string[]>;
  /** Stops a Plan that outlives its host from naming a removed cover. Throws when refused. */
  clearPlanCovers(userId: string): Promise<void>;
  /** Deletes the Plan recap drafts. No foreign key ties them to the auth row, so no cascade reaches them. Throws when refused. */
  clearRecapDrafts(userId: string): Promise<void>;
  /** Remove these objects through the Storage API. Throws when the API refused. */
  removeObjects(keys: readonly string[]): Promise<void>;
  /** GoTrue's admin delete of the auth row. */
  deleteAuthUser(userId: string): Promise<{ error: unknown }>;
  /**
   * Frees deleted accounts' crew places and cancels the nights they owned
   * (migration 0246). It runs after the auth row is gone, in its own
   * transaction, because the delete holds account locks that a crew lock must
   * never follow. Each bounded pass advances pending cleanup across deleted
   * accounts. Later deletes or operator calls continue it. Answers the RPC's
   * data as sent. Throws when refused.
   */
  releaseDepartedCrewPlaces(limit: number): Promise<unknown>;
  /** Whether the auth row has an Apple identity. False for an account that is gone. Throws on a read it could not run. */
  hasAppleIdentity(userId: string): Promise<boolean>;
  /** Apple's token revocation. Never throws. */
  revokeAppleToken(token: AppleToken): Promise<AppleRevokeResult>;
};

export type AccountDeletionOptions = {
  /** The Apple token the deleting device holds, if it signed in with Apple. */
  appleToken?: AppleToken | null;
};

function isMissingPlanCoverColumn(error: { code?: string; message?: string }): boolean {
  return error.code === "42703" || error.code === "PGRST204" || /cover_object_key/.test(error.message ?? "");
}

function supabaseDeps(): AccountDeletionDeps {
  const admin = () => requireSupabaseAdmin();
  const bucket = () => admin().storage.from(STORAGE_BUCKET);
  return {
    async profileForUser(userId) {
      const profile = await profileStore().getByUserId(userId);
      return profile ? { id: profile.id, handle: profile.handle } : null;
    },
    async listObjectKeys(folder) {
      // The Storage API lists ONE level per call and marks a folder by a null
      // id, so a walk is what finds `night-moments/<owner>/<memory>/<file>`.
      const keys: string[] = [];
      const pending = [folder];
      while (pending.length > 0) {
        const dir = pending.pop() as string;
        for (let offset = 0; ; offset += LIST_PAGE) {
          const { data, error } = await bucket().list(dir, { limit: LIST_PAGE, offset });
          if (error) throw new Error(error.message);
          const page = data ?? [];
          for (const entry of page) {
            const path = `${dir}/${entry.name}`;
            if (entry.id === null || entry.id === undefined) pending.push(path);
            else keys.push(path);
          }
          if (keys.length > MAX_OWNED_OBJECTS) {
            throw new Error(`more than ${MAX_OWNED_OBJECTS} objects under ${folder}`);
          }
          if (page.length < LIST_PAGE) break;
        }
      }
      return keys;
    },
    async wallPhotoKeys(profileId) {
      const keys: string[] = [];
      let cursor: string | undefined;
      for (;;) {
        let query = admin().from("venue_photos")
          .select("id, object_key").eq("author_profile_id", profileId)
          .order("id").limit(LIST_PAGE);
        if (cursor) query = query.gt("id", cursor);
        const { data, error } = await query;
        if (error) throw new Error(error.message);
        const page = data ?? [];
        for (const row of page) {
          if (typeof row.object_key === "string") keys.push(row.object_key);
        }
        if (page.length < LIST_PAGE) return keys;
        const last = page.at(-1);
        if (!last) return keys;
        cursor = last.id;
      }
    },
    async messagePhotoKeys(profileId, handle) {
      const read = async (legacy: boolean): Promise<string[]> => {
        const keys: string[] = [];
        let cursor: string | undefined;
        for (;;) {
          const attached = admin().from("messages").select("id, attachment_object_key")
            .not("attachment_object_key", "is", null);
          const query = legacy
            ? attached.eq("sender_handle", handle)
            : attached.or(`sender_profile_id.eq.${profileId},sender_handle.eq.${handle}`);
          const ordered = query.order("id").limit(LIST_PAGE);
          const { data, error } = await (cursor ? ordered.gt("id", cursor) : ordered);
          if (error) throw error;
          const page = data ?? [];
          for (const row of page) {
            if (typeof row.attachment_object_key === "string") keys.push(row.attachment_object_key);
          }
          if (page.length < LIST_PAGE) return keys;
          const last = page.at(-1);
          if (!last) return keys;
          cursor = last.id;
        }
      };
      try {
        return await read(false);
      } catch (error) {
        if (isMissingSenderProfileColumn(error)) return read(true);
        throw error;
      }
    },
    async socialMediaKeys(profileId) {
      const keys: string[] = [];
      // Missing media tables own no objects before their migrations are applied.
      for (const table of [
        "social_post_media",
        "social_post_media_uploads",
        "social_video_uploads",
        "social_post_extra_photos",
      ] as const) {
        let cursor: string | undefined;
        for (;;) {
          let query = admin()
            .from(table)
            .select("object_key")
            .eq("owner_profile_id", profileId)
            .order("object_key", { ascending: true })
            .limit(LIST_PAGE);
          if (cursor) query = query.gt("object_key", cursor);
          const { data, error } = await query;
          if (error) {
            if (isMissingTableSchema(error, [table])) break;
            throw new Error(error.message);
          }
          const page = data ?? [];
          for (const row of page) {
            const key = (row as { object_key?: unknown }).object_key;
            if (typeof key === "string") keys.push(key);
          }
          if (page.length < LIST_PAGE) break;
          const last = page.at(-1);
          if (!last) break;
          cursor = last.object_key;
        }
      }
      let cursor: string | undefined;
      for (;;) {
        let query = admin().from("social_stories").select("id, kind")
          .eq("author_profile_id", profileId).order("id").limit(LIST_PAGE);
        if (cursor) query = query.gt("id", cursor);
        const { data, error } = await query;
        if (error) {
          if (isMissingTableSchema(error, "social_stories")) break;
          throw new Error(error.message);
        }
        for (const story of data) {
          if (story.kind === "video" || story.kind === "photo") keys.push(socialStoryStorageKey(story.id, story.kind));
        }
        if (data.length < LIST_PAGE) break;
        const last = data.at(-1);
        if (!last) break;
        cursor = last.id;
      }
      return keys;
    },
    async evidenceCoverKeys(profileId) {
      const { evidenceCoverKeys } = await import("@/lib/profileCoverCleanup.server");
      return evidenceCoverKeys(profileId);
    },
    async planCoverKeys(userId) {
      const keys: string[] = [];
      let cursor: string | undefined;
      for (;;) {
        let query = admin().from("plans").select("id, cover_object_key")
          .eq("owner_user_id", userId).not("cover_object_key", "is", null)
          .order("id").limit(LIST_PAGE);
        if (cursor) query = query.gt("id", cursor);
        const { data, error } = await query;
        if (error) {
          if (isMissingPlanCoverColumn(error)) return [];
          throw new Error(error.message);
        }
        const page = data ?? [];
        for (const row of page) {
          if (typeof row.cover_object_key === "string") keys.push(row.cover_object_key);
        }
        if (page.length < LIST_PAGE) return keys;
        const last = page.at(-1);
        if (!last) return keys;
        cursor = last.id;
      }
    },
    async clearPlanCovers(userId) {
      const { error } = await admin().from("plans").update({ cover_object_key: null })
        .eq("owner_user_id", userId).not("cover_object_key", "is", null);
      if (error && !isMissingPlanCoverColumn(error)) throw new Error(error.message);
    },
    clearRecapDrafts: (userId) => pendingPlanRecapStore().clearOwner(userId),
    async removeObjects(keys) {
      const { error } = await bucket().remove([...keys]);
      if (error) throw new Error(error.message);
    },
    async deleteAuthUser(userId) {
      const { error } = await admin().auth.admin.deleteUser(userId);
      return { error };
    },
    async releaseDepartedCrewPlaces(limit) {
      const { data, error } = await admin().rpc("release_departed_social_crew_places", { p_limit: limit });
      if (error) throw new Error(error.message);
      return data;
    },
    async hasAppleIdentity(userId) {
      const { data, error } = await admin().auth.admin.getUserById(userId);
      if (error) {
        if (isAlreadyGone(error)) return false;
        throw new Error(error.message);
      }
      return (data.user?.identities ?? []).some((identity) => identity.provider === "apple");
    },
    revokeAppleToken: (token) => revokeAppleToken(token),
  };
}

/** Whether the account has an Apple identity, or null when that could not be read. */
async function appleIdentityBeforeDelete(userId: string, deps: AccountDeletionDeps): Promise<boolean | null> {
  try {
    return await deps.hasAppleIdentity(userId);
  } catch (err) {
    log("error", "account.apple_revoke_failed", { stage: "apple_identity", reason: failureReason(err) });
    return null;
  }
}

async function revokeAppleAfterDelete(token: AppleToken | null, deps: AccountDeletionDeps): Promise<void> {
  if (!token) {
    log("warn", "account.apple_revoke_skipped", { stage: "apple_revoke", reason: "no_token" });
    return;
  }
  const result = await deps.revokeAppleToken(token);
  if (result.status === "revoked") return;
  log("error", "account.apple_revoke_failed", {
    stage: "apple_revoke",
    reason: result.status === "failed" ? result.reason : result.status,
  });
}

/**
 * Every object key this account owns, read while the rows that name them are
 * still there. Throws when any read could not be run: a delete that removed
 * what it could see and left what it could not is not a deletion.
 */
async function collectOwnedObjectKeys(
  userId: string,
  deps: AccountDeletionDeps,
  profile: { id: string; handle: string } | null,
): Promise<string[]> {
  const walked: string[] = [];
  for (const folder of ownedObjectFolders({ userId, profileId: profile?.id ?? null })) {
    walked.push(...(await deps.listObjectKeys(folder)));
  }
  const fromRows = [
    ...(await deps.planCoverKeys(userId)),
    ...(profile
      ? [
          ...(await deps.wallPhotoKeys(profile.id)),
          ...(await deps.messagePhotoKeys(profile.id, profile.handle)),
          ...(await deps.socialMediaKeys(profile.id)),
        ]
      : []),
  ];
  // A walked folder already lists every object in it, staging twins included;
  // only a ROW-named key needs its twin derived.
  const keys = [...new Set([...walked, ...ownedObjectKeysFromRows(fromRows)])];
  if (keys.length > MAX_OWNED_OBJECTS) {
    throw new Error(`more than ${MAX_OWNED_OBJECTS} objects owned by one account`);
  }
  return keys;
}

export async function ownedObjectKeys(userId: string, deps: AccountDeletionDeps): Promise<string[]> {
  return collectOwnedObjectKeys(userId, deps, await deps.profileForUser(userId));
}

/** Delete the account and retain reported cover evidence during storage cleanup. */
export async function deleteOwnAccount(
  userId: string,
  deps: AccountDeletionDeps = supabaseDeps(),
  options: AccountDeletionOptions = {},
): Promise<AccountDeletionOutcome> {
  const id = userId.trim();
  if (!id) return "unavailable";

  let keys: string[];
  let profile: { id: string; handle: string } | null;
  try {
    profile = await deps.profileForUser(id);
    keys = await collectOwnedObjectKeys(id, deps, profile);
  } catch (err) {
    log("error", "account.delete_failed", { stage: "objects_unreadable", reason: failureReason(err) });
    return "unavailable";
  }
  const hasApple = await appleIdentityBeforeDelete(id, deps);

  try {
    if (profile) {
      const evidence = new Set(await deps.evidenceCoverKeys(profile.id));
      keys = keys.filter((key) => !evidence.has(key));
    }
    for (const batch of removalBatches(keys)) await deps.removeObjects(batch);
    await deps.clearPlanCovers(id);
  } catch (err) {
    log("error", "account.delete_failed", { stage: "objects_not_removed", reason: failureReason(err) });
    return "unavailable";
  }

  // Last before the auth row, so another tab has the least time to save a new draft.
  try {
    await deps.clearRecapDrafts(id);
  } catch (err) {
    log("error", "account.delete_failed", { stage: "recap_drafts_not_cleared", reason: failureReason(err) });
    return "unavailable";
  }

  let outcome: AccountDeletionOutcome;
  try {
    let { error } = await deps.deleteAuthUser(id);
    for (let tries = 1; tries < AUTH_DELETE_TRIES && isAuthDatabaseError(error); tries += 1) {
      ({ error } = await deps.deleteAuthUser(id));
    }
    if (!error) outcome = "deleted";
    else if (isAlreadyGone(error)) outcome = "already-gone";
    else {
      log("error", "account.delete_failed", { stage: "auth", reason: failureReason(error) });
      return "unavailable";
    }
  } catch (err) {
    if (isAlreadyGone(err)) outcome = "already-gone";
    else {
      log("error", "account.delete_failed", { stage: "auth", reason: failureReason(err) });
      return "unavailable";
    }
  }

  if (outcome === "deleted" && hasApple) await revokeAppleAfterDelete(options.appleToken ?? null, deps);

  // The account is gone, so its crew places are freed now. A failure here is
  // logged for an operator and finished by the next sweep (any later delete, any
  // admission into that crew, or the runbook call); the answer stays the auth row's.
  // A full batch does not prove more crews are pending, only that some may be.
  try {
    const { crews, released } = crewReleaseAnswer(await deps.releaseDepartedCrewPlaces(CREW_RELEASE_LIMIT));
    if (crews >= CREW_RELEASE_LIMIT) {
      log("warn", "account.delete_crew_release_batch_full", {
        stage: "crew_release",
        crews,
        released,
        limit: CREW_RELEASE_LIMIT,
      });
    }
  } catch (err) {
    log("error", "account.delete_crew_release_failed", { stage: "crew_release", reason: failureReason(err) });
  }

  return outcome;
}
