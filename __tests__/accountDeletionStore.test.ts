import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase", () => ({
  requireSupabaseAdmin: () => {
    throw new Error("the default deps must not be reached by this file");
  },
  STORAGE_BUCKET: "pint-drops",
}));
vi.mock("@/lib/profileStore", () => ({
  profileStore: () => {
    throw new Error("the default deps must not be reached by this file");
  },
}));

const logged = vi.hoisted(() => ({
  events: [] as Array<{ event: string; stage?: unknown }>,
  lines: [] as Array<{ level: string; event: string; context?: Record<string, unknown> }>,
}));
vi.mock("@/lib/log", () => ({
  log: (level: string, event: string, context?: Record<string, unknown>) => {
    logged.events.push({ event, stage: context?.stage });
    logged.lines.push({ level, event, context });
  },
}));

import { accountIsDeleted } from "@/lib/accountDeletion";
import {
  deleteOwnAccount,
  ownedObjectKeys,
  type AccountDeletionDeps,
} from "@/lib/accountDeletion.server";
import type { AppleRevokeResult } from "@/lib/appleSignInRevocation.server";
import type { AppleToken } from "@/lib/appleSignInToken";

const USER = "u0000000-0000-4000-8000-000000000001";
const PROFILE = "p0000000-0000-4000-8000-000000000002";
const MEMORY = "m0000000-0000-4000-8000-000000000003";

type Fake = AccountDeletionDeps & {
  bucket: Set<string>;
  removed: string[][];
  authDeleted: string[];
  authError: { status?: number; code?: string; message?: string } | null;
  authThrows: unknown;
  listThrows: string | null;
  rowsThrow: boolean;
  removeThrows: boolean;
  profile: { id: string; handle: string } | null;
  wallKeys: string[];
  messageKeys: string[];
  messageKeysAskedWith: Array<[string, string]>;
  socialKeys: string[];
  evidenceKeys: string[];
  evidenceThrows: boolean;
  releases: number;
  releaseThrows: boolean;
  releaseAnswer: unknown;
  appleIdentity: boolean;
  appleIdentityThrows: boolean;
  appleRevokes: AppleToken[];
  appleAnswer: AppleRevokeResult;
  appleRevokedAfterAuthDelete: boolean[];
};

/** A bucket that lists by folder the way the Storage API does, and an auth that answers as GoTrue does. */
function fakeDeps(): Fake {
  const fake: Fake = {
    bucket: new Set<string>(),
    removed: [],
    authDeleted: [],
    authError: null,
    authThrows: null,
    listThrows: null,
    rowsThrow: false,
    removeThrows: false,
    profile: { id: PROFILE, handle: "night_owl" },
    wallKeys: [],
    messageKeys: [],
    messageKeysAskedWith: [],
    socialKeys: [],
    evidenceKeys: [],
    evidenceThrows: false,
    releases: 0,
    releaseThrows: false,
    releaseAnswer: { ok: true, crews: 0, released: 0 },
    appleIdentity: false,
    appleIdentityThrows: false,
    appleRevokes: [],
    appleAnswer: { status: "revoked" },
    appleRevokedAfterAuthDelete: [],
    async hasAppleIdentity() {
      if (fake.appleIdentityThrows) throw new Error("GoTrue unavailable");
      return fake.appleIdentity;
    },
    async revokeAppleToken(token) {
      fake.appleRevokes.push(token);
      fake.appleRevokedAfterAuthDelete.push(fake.authDeleted.length > 0);
      return fake.appleAnswer;
    },
    async releaseDepartedCrewPlaces() {
      fake.releases += 1;
      if (fake.releaseThrows) throw new Error("crew release unavailable");
      return fake.releaseAnswer;
    },
    async profileForUser() {
      return fake.profile;
    },
    async listObjectKeys(folder) {
      if (fake.listThrows && folder.startsWith(fake.listThrows)) {
        throw new Error(`could not list ${folder}`);
      }
      return [...fake.bucket].filter((key) => key.startsWith(`${folder}/`));
    },
    async wallPhotoKeys() {
      if (fake.rowsThrow) throw new Error("venue_photos unreadable");
      return fake.wallKeys;
    },
    async messagePhotoKeys(profileId, handle) {
      fake.messageKeysAskedWith.push([profileId, handle]);
      if (fake.rowsThrow) throw new Error("messages unreadable");
      return fake.messageKeys;
    },
    async socialMediaKeys() {
      if (fake.rowsThrow) throw new Error("social media unreadable");
      return fake.socialKeys;
    },
    async evidenceCoverKeys() {
      if (fake.evidenceThrows) throw new Error("evidence unavailable");
      return fake.evidenceKeys;
    },
    async removeObjects(keys) {
      if (fake.removeThrows) throw new Error("storage refused");
      fake.removed.push([...keys]);
      for (const key of keys) fake.bucket.delete(key);
    },
    async deleteAuthUser(userId) {
      if (fake.authThrows) throw fake.authThrows;
      fake.authDeleted.push(userId);
      return { error: fake.authError };
    },
  };
  return fake;
}

function seedPhotos(fake: Fake): string[] {
  const avatar = `avatars/${PROFILE}/gen1/avatar.jpg`;
  const cover = `covers/${PROFILE}/gen2/cover.jpg`;
  const moment = `night-moments/${USER}/${MEMORY}/photo.jpg`;
  const wall = "venue-photos/venue-1/photo-1.jpg";
  const wallStaging = "venue-photos/venue-1/photo-1.staging.jpg";
  const message = "messages/conv-1/msg-1.jpg";
  const stranger = `night-moments/other-user/${MEMORY}/photo.jpg`;
  for (const key of [avatar, cover, moment, wall, wallStaging, message, stranger]) {
    fake.bucket.add(key);
  }
  fake.wallKeys = [wall];
  fake.messageKeys = [message];
  return [avatar, cover, moment, wall, wallStaging, message];
}

beforeEach(() => {
  logged.events = [];
  logged.lines = [];
});

describe("ownedObjectKeys", () => {
  it("collects the folders and the row-named keys, with each serving key's staging twin", async () => {
    const fake = fakeDeps();
    const owned = seedPhotos(fake);

    const keys = await ownedObjectKeys(USER, fake);

    expect([...keys].sort()).toEqual(
      [...owned, "messages/conv-1/msg-1.staging.jpg"].sort(),
    );
    // Another account's Moment photo is not this account's to delete.
    expect(keys).not.toContain(`night-moments/other-user/${MEMORY}/photo.jpg`);
  });

  it("asks for message photos by PROFILE as well as by handle", async () => {
    // Review finding F-4: `sender_handle` is text stamped at send time and a
    // rename does not rewrite it, so a handle-only read left every photo an
    // account sent under an older handle in the bucket. Migration `0151` is
    // what put the un-renameable identity on the row.
    const fake = fakeDeps();
    seedPhotos(fake);

    await ownedObjectKeys(USER, fake);

    expect(fake.messageKeysAskedWith).toEqual([[PROFILE, "night_owl"]]);
  });

  it("collects the account's Social reels and photos 2 to 4 before the rows naming them go", async () => {
    // Codex review on #2186: the profile cascade deletes the video and extra
    // photo rows, and nothing else names those objects, so they are read here
    // or left in the bucket for good.
    const fake = fakeDeps();
    const video = "social-video/00000000-0000-4000-8000-0000000000a1/video.mp4";
    const extra = "social-extra/00000000-0000-4000-8000-0000000000a2/image.jpg";
    fake.socialKeys = [video, extra];

    const keys = await ownedObjectKeys(USER, fake);

    expect(keys).toContain(video);
    expect(keys).toContain(extra);
  });

  it("collects abandoned video generations from the profile folder", async () => {
    const fake = fakeDeps();
    const clip = `social-video/${PROFILE}/videos/upload/generation/clip.mp4`;
    const poster = `social-video/${PROFILE}/videos/upload/generation/poster.jpg`;
    fake.bucket.add(clip);
    fake.bucket.add(poster);
    expect(await ownedObjectKeys(USER, fake)).toEqual(expect.arrayContaining([clip, poster]));
  });

  it("walks only the Moment folder for an account that never claimed a handle", async () => {
    const fake = fakeDeps();
    fake.profile = null;
    const moment = `night-moments/${USER}/${MEMORY}/photo.jpg`;
    fake.bucket.add(moment);
    fake.rowsThrow = true; // no profile, so no row read may even be attempted

    expect(await ownedObjectKeys(USER, fake)).toEqual([moment]);
  });
});

describe("deleteOwnAccount", () => {
  it("preserves recorded evidence while removing other photos", async () => {
    const fake = fakeDeps();
    const owned = seedPhotos(fake);
    const evidence = owned[1]!;
    fake.evidenceKeys.push(evidence);

    expect(await deleteOwnAccount(USER, fake)).toBe("deleted");
    expect(fake.bucket.has(evidence)).toBe(true);
    expect(fake.bucket.has(owned[0]!)).toBe(false);
    expect(fake.bucket.has(owned[2]!)).toBe(false);
  });

  it("keeps the account and photos if evidence cannot be read", async () => {
    const fake = fakeDeps();
    const owned = seedPhotos(fake);
    fake.evidenceThrows = true;

    expect(await deleteOwnAccount(USER, fake)).toBe("unavailable");
    expect(fake.authDeleted).toEqual([]);
    expect(fake.removed).toEqual([]);
    expect(owned.every((key) => fake.bucket.has(key))).toBe(true);
  });

  it("deletes the auth row, then removes the account's objects through the Storage API", async () => {
    const fake = fakeDeps();
    const owned = seedPhotos(fake);
    const removeObjects = fake.removeObjects;
    fake.removeObjects = async (keys) => {
      expect(fake.authDeleted).toEqual([USER]);
      await removeObjects(keys);
    };

    const outcome = await deleteOwnAccount(USER, fake);

    expect(outcome).toBe("deleted");
    expect(fake.removed.flat().sort()).toEqual(
      [...owned, "messages/conv-1/msg-1.staging.jpg"].sort(),
    );
    expect(fake.authDeleted).toEqual([USER]);
    // The stranger's photo is untouched.
    expect(fake.bucket.has(`night-moments/other-user/${MEMORY}/photo.jpg`)).toBe(true);
    expect(logged.events).toEqual([]);
  });

  it("deletes an account that never onboarded and owns nothing, with no removal call", async () => {
    const fake = fakeDeps();
    fake.profile = null;

    expect(await deleteOwnAccount(USER, fake)).toBe("deleted");
    expect(fake.removed).toEqual([]);
    expect(fake.authDeleted).toEqual([USER]);
  });

  it("reads an account that is already gone as a success", async () => {
    const fake = fakeDeps();
    fake.authError = { status: 404, code: "user_not_found", message: "User not found" };

    const outcome = await deleteOwnAccount(USER, fake);

    expect(outcome).toBe("already-gone");
    expect(accountIsDeleted(outcome)).toBe(true);
    // Not an outage, so nothing is logged as one.
    expect(logged.events).toEqual([]);
  });

  it("reads a message-only not-found the same way", async () => {
    const fake = fakeDeps();
    fake.authError = { message: "User not found" };

    expect(await deleteOwnAccount(USER, fake)).toBe("already-gone");
  });

  it("refuses before removing anything when the objects could not be listed", async () => {
    // A delete that removed what it could see and left what it could not is
    // not a deletion. Nothing is removed and the auth row stays.
    const fake = fakeDeps();
    seedPhotos(fake);
    fake.listThrows = `night-moments/${USER}`;

    const outcome = await deleteOwnAccount(USER, fake);

    expect(outcome).toBe("unavailable");
    expect(accountIsDeleted(outcome)).toBe(false);
    expect(fake.removed).toEqual([]);
    expect(fake.authDeleted).toEqual([]);
    expect(logged.events).toEqual([{ event: "account.delete_failed", stage: "objects_unreadable" }]);
  });

  it("refuses before removing anything when the rows naming the objects could not be read", async () => {
    const fake = fakeDeps();
    seedPhotos(fake);
    fake.rowsThrow = true;

    expect(await deleteOwnAccount(USER, fake)).toBe("unavailable");
    expect(fake.removed).toEqual([]);
    expect(fake.authDeleted).toEqual([]);
  });

  it("keeps the account's photos when the auth delete could not run - F-5", async () => {
    // THE REGRESSION. The first cut removed every object BEFORE the auth
    // delete, so an auth failure answered "Your account could not be deleted.
    // Try again." over a live account whose avatar, covers, Moments and pub
    // wall photos were already irreversibly gone, with the wall rows still on
    // public walls as broken images.
    const fake = fakeDeps();
    const owned = seedPhotos(fake);
    fake.authError = { status: 500, message: "database unavailable" };

    const outcome = await deleteOwnAccount(USER, fake);

    expect(outcome).toBe("unavailable");
    expect(accountIsDeleted(outcome)).toBe(false);
    expect(fake.removed).toEqual([]);
    for (const key of owned) expect(fake.bucket.has(key)).toBe(true);
    expect(logged.events).toEqual([{ event: "account.delete_failed", stage: "auth" }]);
  });

  it("survives a throwing auth client rather than taking the route down, and removes nothing", async () => {
    const fake = fakeDeps();
    const owned = seedPhotos(fake);
    fake.authThrows = new Error("network down");

    expect(await deleteOwnAccount(USER, fake)).toBe("unavailable");
    expect(fake.removed).toEqual([]);
    for (const key of owned) expect(fake.bucket.has(key)).toBe(true);
    expect(logged.events).toEqual([{ event: "account.delete_failed", stage: "auth" }]);
  });

  it("stays deleted when the Storage API refused the removal, and names the orphans", async () => {
    // The account is gone; saying it is not would be the same lie in mirror
    // image. The bytes nobody could remove are logged for an operator sweep,
    // and no product surface can serve one: the trigger has already deleted
    // the wall rows and cleared the message columns that named them.
    const fake = fakeDeps();
    seedPhotos(fake);
    fake.removeThrows = true;

    const outcome = await deleteOwnAccount(USER, fake);

    expect(outcome).toBe("deleted");
    expect(fake.authDeleted).toEqual([USER]);
    expect(logged.events).toEqual([
      { event: "account.delete_objects_orphaned", stage: "objects_not_removed" },
    ]);
  });

  it("removes the folder-walked objects on a retry after a removal that failed", async () => {
    // The first attempt deleted the auth row and could not reach Storage. The
    // retry reads `already-gone`, and the folder walk still lists the avatar,
    // the cover and the Moment photo by PREFIX, so they leave on the second go.
    const fake = fakeDeps();
    seedPhotos(fake);
    fake.removeThrows = true;
    expect(await deleteOwnAccount(USER, fake)).toBe("deleted");

    fake.removeThrows = false;
    // The trigger cleared the rows that named the wall and message photos.
    fake.wallKeys = [];
    fake.messageKeys = [];
    fake.authError = { status: 404, code: "user_not_found" };
    expect(await deleteOwnAccount(USER, fake)).toBe("already-gone");

    expect([...fake.bucket].sort()).toEqual(
      [
        `night-moments/other-user/${MEMORY}/photo.jpg`,
        "venue-photos/venue-1/photo-1.jpg",
        "venue-photos/venue-1/photo-1.staging.jpg",
        "messages/conv-1/msg-1.jpg",
      ].sort(),
    );
  });

  it("frees the deleted account's crew places once the auth row is gone, and again on a repeated delete", async () => {
    const fake = fakeDeps();
    expect(await deleteOwnAccount(USER, fake)).toBe("deleted");
    expect(fake.releases).toBe(1);

    fake.authError = { status: 404, code: "user_not_found", message: "User not found" };
    expect(await deleteOwnAccount(USER, fake)).toBe("already-gone");
    expect(fake.releases).toBe(2);
  });

  it("logs a crew release that failed for an operator, and the deleted account still answers deleted", async () => {
    const fake = fakeDeps();
    seedPhotos(fake);
    fake.releaseThrows = true;
    expect(await deleteOwnAccount(USER, fake)).toBe("deleted");
    expect(logged.events).toContainEqual({ event: "account.delete_crew_release_failed", stage: "crew_release" });
    expect(fake.removed.length).toBeGreaterThan(0);
  });

  it("does not claim that crew cleanup may remain below the batch limit", async () => {
    const fake = fakeDeps();
    fake.releaseAnswer = { ok: true, crews: 19, released: 25 };
    expect(await deleteOwnAccount(USER, fake)).toBe("deleted");
    expect(logged.events.map((line) => line.event)).not.toContain("account.delete_crew_release_batch_full");
  });

  it.each(["deleted", "already-gone"] as const)("keeps %s and removes this call's photos after a full crew batch", async (outcome) => {
    const fake = fakeDeps();
    const owned = seedPhotos(fake);
    fake.releaseAnswer = { ok: true, crews: 20, released: 31 };
    if (outcome === "already-gone") fake.authError = { status: 404, code: "user_not_found", message: "User not found" };
    expect(await deleteOwnAccount(USER, fake)).toBe(outcome);
    expect(logged.lines).toContainEqual({
      level: "warn",
      event: "account.delete_crew_release_batch_full",
      context: { stage: "crew_release", crews: 20, released: 31, limit: 20 },
    });
    expect(logged.events.map((line) => line.event)).not.toContain("account.delete_crew_release_failed");
    for (const object of owned) expect(fake.bucket.has(object)).toBe(false);
    expect(fake.bucket.has(`night-moments/other-user/${MEMORY}/photo.jpg`)).toBe(true);
  });

  it.each([
    ["no answer", null],
    ["a refusal", { ok: false, crews: 0, released: 0 }],
    ["a missing count", { ok: true, released: 0 }],
    ["a count that is not a whole number", { ok: true, crews: "20", released: 0 }],
  ])("logs a crew release that answered with %s as failed, and the deleted account still answers deleted", async (_label, answer) => {
    const fake = fakeDeps();
    seedPhotos(fake);
    fake.releaseAnswer = answer;
    expect(await deleteOwnAccount(USER, fake)).toBe("deleted");
    expect(logged.events).toContainEqual({ event: "account.delete_crew_release_failed", stage: "crew_release" });
    expect(logged.events.map((line) => line.event)).not.toContain("account.delete_crew_release_batch_full");
    expect(fake.removed.length).toBeGreaterThan(0);
  });

  it("releases nothing when the auth row could not be deleted", async () => {
    const fake = fakeDeps();
    fake.authError = { status: 500, message: "database unavailable" };
    expect(await deleteOwnAccount(USER, fake)).toBe("unavailable");
    expect(fake.releases).toBe(0);
  });

  it("never reaches the seam for an empty id", async () => {
    const fake = fakeDeps();

    expect(await deleteOwnAccount("   ", fake)).toBe("unavailable");
    expect(fake.authDeleted).toEqual([]);
    expect(fake.removed).toEqual([]);
  });
});

describe("deleteOwnAccount with Sign in with Apple", () => {
  const APPLE_TOKEN: AppleToken = { value: "r.apple-refresh-token-value", type: "refresh_token" };

  function appleLines() {
    return logged.lines.filter((line) => line.event.startsWith("account.apple_revoke"));
  }

  it("revokes the Apple token once the auth row is gone", async () => {
    const fake = fakeDeps();
    fake.appleIdentity = true;

    expect(await deleteOwnAccount(USER, fake, { appleToken: APPLE_TOKEN })).toBe("deleted");
    expect(fake.appleRevokes).toEqual([APPLE_TOKEN]);
    expect(fake.appleRevokedAfterAuthDelete).toEqual([true]);
    expect(appleLines()).toEqual([]);
  });

  it("still deletes the account when Apple refuses, and logs the failure with no token", async () => {
    const fake = fakeDeps();
    fake.appleIdentity = true;
    fake.appleAnswer = { status: "failed", reason: "http_503" };

    expect(await deleteOwnAccount(USER, fake, { appleToken: APPLE_TOKEN })).toBe("deleted");
    expect(appleLines()).toEqual([
      { level: "error", event: "account.apple_revoke_failed", context: { stage: "apple_revoke", reason: "http_503" } },
    ]);
    expect(JSON.stringify(logged.lines)).not.toContain(APPLE_TOKEN.value);
  });

  it("logs a missing Sign in with Apple key as a failure, and the account is still deleted", async () => {
    const fake = fakeDeps();
    fake.appleIdentity = true;
    fake.appleAnswer = { status: "not_configured" };

    expect(await deleteOwnAccount(USER, fake, { appleToken: APPLE_TOKEN })).toBe("deleted");
    expect(appleLines()).toEqual([
      { level: "error", event: "account.apple_revoke_failed", context: { stage: "apple_revoke", reason: "not_configured" } },
    ]);
  });

  it("flags an Apple account that sent no token, and makes no Apple call", async () => {
    const fake = fakeDeps();
    fake.appleIdentity = true;

    expect(await deleteOwnAccount(USER, fake)).toBe("deleted");
    expect(fake.appleRevokes).toEqual([]);
    expect(appleLines()).toEqual([
      { level: "warn", event: "account.apple_revoke_skipped", context: { stage: "apple_revoke", reason: "no_token" } },
    ]);
  });

  it("makes no Apple call for an account with no Apple identity, whatever the request sent", async () => {
    const fake = fakeDeps();

    expect(await deleteOwnAccount(USER, fake, { appleToken: APPLE_TOKEN })).toBe("deleted");
    expect(fake.appleRevokes).toEqual([]);
    expect(logged.events).toEqual([]);
  });

  it("deletes the account when the Apple identity could not be read, and logs it", async () => {
    const fake = fakeDeps();
    fake.appleIdentityThrows = true;

    expect(await deleteOwnAccount(USER, fake, { appleToken: APPLE_TOKEN })).toBe("deleted");
    expect(fake.authDeleted).toEqual([USER]);
    expect(fake.appleRevokes).toEqual([]);
    expect(appleLines()).toEqual([
      {
        level: "error",
        event: "account.apple_revoke_failed",
        context: { stage: "apple_identity", reason: "GoTrue unavailable" },
      },
    ]);
  });

  it("revokes nothing when the auth row could not be deleted", async () => {
    const fake = fakeDeps();
    fake.appleIdentity = true;
    fake.authError = { status: 500, message: "database unavailable" };

    expect(await deleteOwnAccount(USER, fake, { appleToken: APPLE_TOKEN })).toBe("unavailable");
    expect(fake.appleRevokes).toEqual([]);
  });
});
