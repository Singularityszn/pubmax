// The whole journey a photo takes to a pub's wall, through the real route.
//
// The five things this pins are the five that would each be a quiet lie:
//   - the cap really stops the hundred-and-first photo for that account;
//   - a refused scan leaves nothing on the serving key, and nothing on the wall,
//     while a scan that could not RUN never closes the wall;
//   - the crosspost box never claims a feed post that does not exist;
//   - the wall's public read says nothing private about its authors, and does
//     carry the brass mark, off the one shared projection;
//   - a reader flag queues, a moderator hides, and a hide is reversible.

import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/serverEnv", () => ({ assertServerEnv: () => {} }));

const limitState = vi.hoisted(() => ({ limited: false, unavailable: false }));

vi.mock("@/lib/supabase", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/supabase")>();
  return { ...actual, isSupabaseConfigured: () => limitState.unavailable, requiresSupabaseStore: () => false,
    checkRateLimitDurableDetailed: async () => ({ verdict: null, reason: "error" }) };
});

vi.mock("@/lib/pintDrops", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/pintDrops")>();
  return { ...actual, isLimited: async (...args: Parameters<typeof actual.isLimited>) =>
    limitState.unavailable ? actual.isLimited(...args) : limitState.limited };
});

const identityState = vi.hoisted(() => ({
  ok: true,
  accountId: "user-alice",
  profileId: "",
  handle: "alice",
}));
vi.mock("@/lib/contributionIdentity.server", () => ({
  resolveContributionIdentity: async () =>
    identityState.ok
      ? {
          ok: true,
          accountId: identityState.accountId,
          actor: `profile:${identityState.profileId}`,
          handle: identityState.handle,
        }
      : {
          ok: false,
          body: { status: "sign_in_required", error: "Sign in to contribute." },
          httpStatus: 401,
        },
}));

const dobState = vi.hoisted(() => ({ dateOfBirth: "1990-05-04" as string | null }));
vi.mock("@/lib/privateIdentityStore", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/privateIdentityStore")>();
  return {
    ...actual,
    privateIdentityStore: () => ({
      read: async () =>
        dobState.dateOfBirth ? { dateOfBirth: dobState.dateOfBirth } : null,
    }),
  };
});

const moderatorState = vi.hoisted(() => ({ moderator: false }));
vi.mock("@/lib/adminAuth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/adminAuth")>();
  return { ...actual, isModerator: () => moderatorState.moderator };
});

const logState = vi.hoisted(() => ({
  entries: [] as { level: string; event: string; fields: unknown }[],
}));
vi.mock("@/lib/log", () => ({
  log: (level: string, event: string, fields: unknown) => {
    logState.entries.push({ level, event, fields });
  },
  redact: (value: unknown) => value,
}));

// The ONE venue resolver every community write runs through. Its own rules are
// pinned in its own suite; here an alias and an unknown id stand in for it so
// the route's use of the answer is what is under test.
vi.mock("@/lib/venueWriteTarget.server", () => ({
  resolveWritableVenueId: async (venueId: string) =>
    venueId === "venue-unknown"
      ? { ok: false, status: 400, error: "Pick a venue from the map." }
      : { ok: true, venueId: venueId === "venue-old-alias" ? "venue-abc" : venueId },
}));

import { GET, POST } from "@/app/api/venue-photos/route";
import { __setVenuePhotoRouteDepsForTest } from "@/lib/venuePhotoRouteDeps.server";
import { __resetPintDrops } from "@/lib/pintDrops";
import * as pintDrops from "@/lib/pintDrops";
import {
  __resetMemoryProfiles,
  memoryProfileStore,
  profileStore,
} from "@/lib/profileStore";
import type { VenuePhotoStorage } from "@/lib/venuePhotoMedia.server";
import {
  __resetVenuePhotos,
  venuePhotoStore,
} from "@/lib/venuePhotoStore";
import {
  VENUE_PHOTO_CAP_PER_ACCOUNT,
  venuePhotoServingKey,
  type VenuePhotoCrosspost,
} from "@/lib/venuePhotos";

const VENUE = "venue-abc";

async function jpeg(): Promise<File> {
  const bytes = await sharp({
    create: { width: 1200, height: 1500, channels: 3, background: "#2b1d14" },
  })
    .jpeg()
    .toBuffer();
  return new File([bytes], "pint.jpg", { type: "image/jpeg" });
}

/** A JPEG with a fake GPS block, to prove the strip step really runs. */
async function jpegWithFakeGps(): Promise<File> {
  const base = await sharp({
    create: { width: 900, height: 1100, channels: 3, background: "#31485f" },
  })
    .jpeg()
    .toBuffer();
  const payload = Buffer.from("Exif\0\0FAKE-GPS-LAT-51.5074-LON-0.1278", "binary");
  const app1 = Buffer.alloc(4 + payload.length);
  app1[0] = 0xff;
  app1[1] = 0xe1;
  app1.writeUInt16BE(payload.length + 2, 2);
  payload.copy(app1, 4);
  const withGps = Buffer.concat([base.subarray(0, 2), app1, base.subarray(2)]);
  return new File([withGps], "geo.jpg", { type: "image/jpeg" });
}

function memoryStorage(): VenuePhotoStorage & {
  uploads: Array<{ path: string; bytes: Buffer }>;
  keys: () => string[];
} {
  const uploads: Array<{ path: string; bytes: Buffer }> = [];
  const objects = new Map<string, Buffer>();
  return {
    uploads,
    keys: () => [...objects.keys()],
    async upload(path, bytes) {
      objects.set(path, Buffer.from(bytes));
      uploads.push({ path, bytes: Buffer.from(bytes) });
    },
    // Promotion proves its own write through this, so the fake has to answer
    // like a bucket: absent, unreadable, or the bytes it was handed.
    async readBack(path) {
      const bytes = objects.get(path);
      if (!bytes) return { ok: false, failure: "storage_error", detail: "Object not found" };
      if (!bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) {
        return { ok: false, failure: "magic_bytes_mismatch", detail: `${bytes.byteLength} bytes` };
      }
      return { ok: true, image: { bytes, contentType: "image/jpeg" } };
    },
    async remove(paths) {
      for (const path of paths) objects.delete(path);
    },
    async sign(path) {
      return objects.has(path) ? `https://storage.test/${path}?sig=1` : null;
    },
  };
}

function upload(
  file: File,
  post: Record<string, unknown> = { venueId: VENUE },
): Request {
  const body = new FormData();
  body.set("post", JSON.stringify(post));
  body.set("photo", file);
  return new Request("http://localhost/api/venue-photos", { method: "POST", body });
}

function json(body: Record<string, unknown>): Request {
  return new Request("http://localhost/api/venue-photos", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function wall(query = `venueId=${VENUE}`): Request {
  return new Request(`http://localhost/api/venue-photos?${query}`);
}

let crosspostCalls: number;
let crosspostAnswer: VenuePhotoCrosspost;

function deps(decision: "approved" | "needs_review" = "approved", storage = memoryStorage()) {
  __setVenuePhotoRouteDepsForTest({
    storage,
    moderation: () => ({ moderate: async () => ({ decision }) }),
    crosspost: async () => {
      crosspostCalls += 1;
      return crosspostAnswer;
    },
  });
  return storage;
}

beforeEach(async () => {
  __resetVenuePhotos();
  __resetMemoryProfiles();
  __resetPintDrops();
  __setVenuePhotoRouteDepsForTest(null);
  limitState.limited = false;
  limitState.unavailable = false;
  moderatorState.moderator = false;
  dobState.dateOfBirth = "1990-05-04";
  identityState.ok = true;
  crosspostCalls = 0;
  crosspostAnswer = { state: "posted", postId: "post-1" };
  await memoryProfileStore.createOwned("alice", "user-alice");
  const profile = await profileStore().getByHandle("alice");
  identityState.profileId = profile!.id;
});

afterEach(() => {
  __setVenuePhotoRouteDepsForTest(null);
});

describe("posting a photo to a wall", () => {
  it("removes the promoted object when the row cannot be saved", async () => {
    const storage = deps("approved");
    const create = vi.spyOn(venuePhotoStore(), "create").mockRejectedValueOnce(new Error("store unavailable"));
    try {
      const response = await POST(upload(await jpeg()));
      expect(response.status).toBe(503);
      expect(storage.keys()).toEqual([]);
    } finally {
      create.mockRestore();
    }
  });
  it("keeps the object when a failed response follows a saved row", async () => {
    const storage = deps("approved");
    const store = venuePhotoStore();
    const save = store.create.bind(store);
    const create = vi.spyOn(store, "create").mockImplementationOnce(async (fields) => {
      await save(fields);
      throw new Error("response lost");
    });
    try {
      expect((await POST(upload(await jpeg()))).status).toBe(503);
      expect(storage.keys()).toHaveLength(1);
    } finally {
      create.mockRestore();
    }
  });
  it("keeps the object when the saved row cannot be checked", async () => {
    const storage = deps("approved");
    const store = venuePhotoStore();
    const create = vi.spyOn(store, "create").mockRejectedValueOnce(new Error("response lost"));
    const lookup = vi.spyOn(store, "getByIdForCleanup").mockRejectedValueOnce(new Error("store unavailable"));
    try {
      expect((await POST(upload(await jpeg()))).status).toBe(503);
      expect(storage.keys()).toHaveLength(1);
    } finally {
      create.mockRestore();
      lookup.mockRestore();
    }
  });
  it("promotes an approved photo to the venue's own serving key", async () => {
    const storage = deps("approved");
    const response = await POST(upload(await jpeg(), { venueId: VENUE, drinkCategory: "beer", caption: "First of the night" }));

    expect(response.status).toBe(201);
    const body = await response.json();
    expect(body.photo.venueId).toBe(VENUE);
    expect(body.photo.caption).toBe("First of the night");
    expect(body.photo.drinkCategory).toBe("beer");
    expect(body.photo.url).toBe(`/api/venue-photo/${VENUE}/${body.photo.id}`);

    // Staged first, promoted second, staging cleaned up.
    expect(storage.uploads.some((u) => u.path.endsWith(".staging.jpg"))).toBe(true);
    expect(storage.keys()).toEqual([venuePhotoServingKey(VENUE, body.photo.id)]);
  });

  it("strips a photo's location before it is stored anywhere", async () => {
    const storage = deps("approved");
    await POST(upload(await jpegWithFakeGps()));
    for (const { bytes } of storage.uploads) {
      expect(bytes.toString("binary")).not.toContain("FAKE-GPS-LAT");
    }
  });

  it("refuses a signed-out caller before it spends a scan", async () => {
    identityState.ok = false;
    const storage = deps("approved");
    const response = await POST(upload(await jpeg()));
    expect(response.status).toBe(401);
    expect(storage.uploads).toHaveLength(0);
  });

  it.each([null, "2015-01-01"])("accepts a photo with age evidence %s", async (dateOfBirth) => {
    dobState.dateOfBirth = dateOfBirth;
    deps("approved");
    const response = await POST(upload(await jpeg()));
    expect(response.status).toBe(201);
    expect((await response.json()).photo.venueId).toBe(VENUE);
  });

  it("refuses an off-taxonomy tag rather than quietly untagging it", async () => {
    deps("approved");
    const response = await POST(upload(await jpeg(), { venueId: VENUE, drinkCategory: "mead" }));
    expect(response.status).toBe(400);
    expect((await response.json()).error).toMatch(/listed drink/i);
  });

  it("stops at the captain's hundred for that account and that pub", async () => {
    deps("approved");
    const store = venuePhotoStore();
    for (let i = 0; i < VENUE_PHOTO_CAP_PER_ACCOUNT; i += 1) {
      const photoId = crypto.randomUUID();
      await store.create({
        id: photoId,
        venueId: VENUE,
        wallCategory: "pint",
        placeLabel: "",
        authorActor: `profile:${identityState.profileId}`,
        authorProfileId: identityState.profileId,
        objectKey: venuePhotoServingKey(VENUE, photoId),
        drinkCategory: null,
        caption: "",
        width: 1080,
        height: 1350,
      });
    }

    const response = await POST(upload(await jpeg()));
    expect(response.status).toBe(409);
    expect((await response.json()).code).toBe("PHOTO_CAP_REACHED");

    // The same account has a whole hundred waiting at the pub next door.
    const elsewhere = await POST(upload(await jpeg(), { venueId: "venue-xyz" }));
    expect(elsewhere.status).toBe(201);
  });

  it("refuses a venue id the resolver does not know, before it spends a scan", async () => {
    const storage = deps("approved");
    const response = await POST(upload(await jpeg(), { venueId: "venue-unknown" }));
    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe("Pick a venue from the map.");
    expect(storage.uploads).toHaveLength(0);
    expect((await venuePhotoStore().listForVenue("venue-unknown", {})).photos).toEqual([]);
  });

  it("stores a photo posted under an alias on the canonical venue's wall", async () => {
    const storage = deps("approved");
    const response = await POST(upload(await jpeg(), { venueId: "venue-old-alias" }));
    expect(response.status).toBe(201);
    const body = await response.json();
    expect(body.photo.venueId).toBe(VENUE);
    expect(body.photo.url).toBe(`/api/venue-photo/${VENUE}/${body.photo.id}`);
    expect(storage.keys()).toEqual([venuePhotoServingKey(VENUE, body.photo.id)]);
  });

  it("refuses over the per-account budget, and the budget fails closed", async () => {
    limitState.limited = true;
    const storage = deps("approved");
    const response = await POST(upload(await jpeg()));
    expect(response.status).toBe(429);
    expect(storage.uploads).toHaveLength(0);

    limitState.limited = false;
    limitState.unavailable = true;
    const unavailable = await POST(upload(await jpeg()));
    expect(unavailable.status).toBe(429);
    expect(storage.uploads).toHaveLength(0);
  });
});

describe("a photo the safety scan refuses", () => {
  it("never reaches the serving key, the wall, or the count", async () => {
    const storage = deps("needs_review");
    const response = await POST(upload(await jpeg()));

    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.code).toBe("PHOTO_REFUSED");
    expect(body.error).toMatch(/did not pass our checks/i);
    // Honest friction: it says what happened and hands back the next move.
    expect(body.error).toMatch(/Choose another/i);
    expect(body.error).not.toMatch(/moderation|adapter|openai|scan failed/i);

    expect(storage.keys()).toEqual([]);
    const page = await (await GET(wall())).json();
    expect(page.photos).toEqual([]);
    expect(
      await venuePhotoStore().countForAuthorAtVenue(identityState.profileId, VENUE),
    ).toBe(0);
  });

  // Only a real negative verdict refuses. A scanner nobody configured, or one
  // that is down, is a fact about us: the wall still takes the photo and the
  // moderator report/hide lane is the safety net.
  it("still takes the photo when no scan provider is configured", async () => {
    const storage = memoryStorage();
    __setVenuePhotoRouteDepsForTest({
      storage,
      moderation: () => {
        throw new Error("no key configured");
      },
      crosspost: async () => ({ state: "off" }),
    });
    const response = await POST(upload(await jpeg()));
    expect(response.status).toBe(201);
    expect(storage.keys()).toEqual([venuePhotoServingKey(VENUE, (await response.json()).photo.id)]);
    const page = await (await GET(wall())).json();
    expect(page.photos).toHaveLength(1);
  });

  it("still takes the photo when the scan provider is down", async () => {
    const storage = memoryStorage();
    __setVenuePhotoRouteDepsForTest({
      storage,
      moderation: () => ({
        moderate: async () => {
          throw new Error("offline");
        },
      }),
      crosspost: async () => ({ state: "off" }),
    });
    const response = await POST(upload(await jpeg()));
    expect(response.status).toBe(201);
    expect(storage.keys()).toHaveLength(1);
    expect(
      await venuePhotoStore().countForAuthorAtVenue(identityState.profileId, VENUE),
    ).toBe(1);
  });
});

describe("the crosspost box tells the truth", () => {
  it("does not touch the feed when nobody ticked it", async () => {
    deps("approved");
    const response = await POST(upload(await jpeg(), { venueId: VENUE }));
    expect(crosspostCalls).toBe(0);
    expect((await response.json()).crosspost).toEqual({ state: "off" });
  });

  it("claims a feed post only when one really exists", async () => {
    deps("approved");
    const response = await POST(
      upload(await jpeg(), { venueId: VENUE, shareToFeed: true }),
    );
    expect(crosspostCalls).toBe(1);
    expect((await response.json()).crosspost).toEqual({ state: "posted", postId: "post-1" });
  });

  it("says the feed did not take it when Social is not verified for that account", async () => {
    crosspostAnswer = { state: "unavailable" };
    deps("approved");
    const response = await POST(
      upload(await jpeg(), { venueId: VENUE, shareToFeed: true }),
    );
    const body = await response.json();
    // The wall still took it. Failing the whole request would throw away work
    // the drinker already did.
    expect(response.status).toBe(201);
    expect(body.photo.id).toBeTruthy();
    expect(body.crosspost).toEqual({ state: "unavailable" });
    expect(body.crosspost.postId).toBeUndefined();
  });
});

describe("reading a wall", () => {
  async function post(caption = ""): Promise<string> {
    const response = await POST(upload(await jpeg(), { venueId: VENUE, caption }));
    return (await response.json()).photo.id as string;
  }

  it("carries the handle, the face and the brass mark, and nothing private", async () => {
    deps("approved");
    await memoryProfileStore.setOwnedImage("alice", "avatar", {
      objectKey: `avatars/${identityState.profileId}/gen-1/image.jpg`,
      generation: "gen-1",
      moderationState: "approved",
    });
    const record = await memoryProfileStore.getByHandle("alice");
    (record as { foundingMemberNumber?: number }).foundingMemberNumber = 7;
    await post("Cold one");

    const page = await (await GET(wall())).json();
    expect(page.status).toBe("ready");
    expect(page.photos[0].author).toEqual({
      handle: "alice",
      avatarUrl: `/api/avatar/${identityState.profileId}/gen-1`,
      foundingMemberNumber: 7,
    });
    // No private field, and no storage key, ever crosses this wire.
    const serialised = JSON.stringify(page);
    expect(serialised).not.toContain("venue-photos/");
    expect(serialised).not.toContain("dateOfBirth");
    expect(serialised).not.toContain("user-alice");
    expect(serialised).not.toContain("authorProfileId");
  });

  it("pages rather than truncating", async () => {
    deps("approved");
    const ids = [await post("one"), await post("two"), await post("three")];
    const first = await (await GET(wall(`venueId=${VENUE}&limit=2`))).json();
    expect(first.photos).toHaveLength(2);
    expect(first.nextCursor).toBeTruthy();

    const second = await (
      await GET(wall(`venueId=${VENUE}&limit=2&cursor=${encodeURIComponent(first.nextCursor)}`))
    ).json();
    expect(second.photos).toHaveLength(1);
    expect(second.nextCursor).toBeNull();
    expect(
      [...first.photos, ...second.photos].map((p: { id: string }) => p.id).sort(),
    ).toEqual([...ids].sort());
  });

  it("asks for a venue rather than answering with somebody's whole wall", async () => {
    const response = await GET(new Request("http://localhost/api/venue-photos"));
    expect(response.status).toBe(400);
  });
});

describe("taking a photo down", () => {
  it("limits JSON actions before reading the body", async () => {
    const limit = vi.spyOn(pintDrops, "isLimited").mockResolvedValueOnce(true);
    const request = new Request("http://localhost/api/venue-photos", { method: "POST", body: "{" });
    try { expect((await POST(request)).status).toBe(429); expect(request.bodyUsed).toBe(false); }
    finally { limit.mockRestore(); }
  });
  it("rejects oversized JSON actions", async () => {
    const request = new Request("http://localhost/api/venue-photos", { method: "POST", body: JSON.stringify({ action: "x".repeat(65536) }) });
    expect((await POST(request)).status).toBe(413);
  });
  async function post(): Promise<string> {
    const response = await POST(upload(await jpeg()));
    return (await response.json()).photo.id as string;
  }

  it("lets its author delete it, bytes included, and nobody else", async () => {
    const storage = deps("approved");
    const id = await post();
    expect(storage.keys()).toEqual([venuePhotoServingKey(VENUE, id)]);

    const mallory = identityState.profileId;
    identityState.profileId = crypto.randomUUID();
    const refused = await POST(json({ action: "delete", id }));
    expect(refused.status).toBe(404);
    expect(storage.keys()).toHaveLength(1);
    identityState.profileId = mallory;

    const deleted = await POST(json({ action: "delete", id }));
    expect(deleted.status).toBe(200);
    expect(storage.keys()).toEqual([]);
    expect(await venuePhotoStore().getById(id)).toBeNull();
  });

  it("spends a budget on an author delete, like every other write", async () => {
    const storage = deps("approved");
    const id = await post();
    limitState.limited = true;
    const refused = await POST(json({ action: "delete", id }));
    expect(refused.status).toBe(429);
    expect((await refused.json()).code).toBe("RATE_LIMITED");
    expect(storage.keys()).toHaveLength(1);
    expect(await venuePhotoStore().getById(id)).not.toBeNull();
  });

  it("refuses an author delete once a moderator has hidden it, so the trail stays", async () => {
    const storage = deps("approved");
    const id = await post();
    await venuePhotoStore().report(id, "report", "actor-1");
    await venuePhotoStore().moderate(id, "hidden", "terrorism");

    const refused = await POST(json({ action: "delete", id }));
    expect(refused.status).toBe(404);
    expect(storage.keys()).toHaveLength(1);
    expect((await venuePhotoStore().getById(id))?.moderationState).toBe("hidden");
  });

  it("commits the row delete when storage removal fails afterward", async () => {
    logState.entries.length = 0;
    const storage = deps("approved");
    const id = await post();
    const servingKey = venuePhotoServingKey(VENUE, id);
    const spy = vi.spyOn(storage, "remove").mockRejectedValueOnce(new Error("bucket down"));

    const deleted = await POST(json({ action: "delete", id }));
    expect(deleted.status).toBe(200);
    expect(await venuePhotoStore().getById(id)).toBeNull();
    expect(storage.keys()).toEqual([servingKey]);
    expect(logState.entries).toContainEqual(
      expect.objectContaining({
        level: "error",
        event: "venue_photo.delete_bytes_orphaned",
        fields: expect.objectContaining({ objectKey: servingKey, stagingKey: expect.any(String) }),
      }),
    );
    spy.mockRestore();

    const retried = await POST(json({ action: "delete", id }));
    expect(retried.status).toBe(404);
  });

  it("lets a reader flag it without hiding it", async () => {
    deps("approved");
    const id = await post();
    const flagged = await POST(json({ action: "report", id, reason: "not this pub" }));
    expect(flagged.status).toBe(200);
    // A flag is never a one-tap eraser.
    expect((await (await GET(wall())).json()).photos).toHaveLength(1);
    expect((await venuePhotoStore().getById(id))?.reportCount).toBe(1);
  });

  it("hides a wall photo after an other report and records the decision", async () => {
    deps("approved");
    const id = await post();
    expect((await POST(json({ action: "report", id, reason: "other" }))).status).toBe(200);
    moderatorState.moderator = true;
    expect((await POST(json({ action: "hide", id, category: "terrorism" }))).status).toBe(200);
    expect(await venuePhotoStore().getById(id)).toMatchObject({ reportReason: "other", moderatorNote: "terrorism" });
    expect((await (await GET(wall())).json()).photos).toHaveLength(0);
  });

  it("lets only a moderator hide it, and the hide stays reversible", async () => {
    deps("approved");
    const id = await post();

    expect((await POST(json({ action: "hide", id }))).status).toBe(403);
    expect((await (await GET(wall())).json()).photos).toHaveLength(1);

    moderatorState.moderator = true;
    expect((await POST(json({ action: "hide", id, category: "terrorism" }))).status).toBe(409);
    expect((await POST(json({ action: "report", id, reason: "report" }))).status).toBe(200);
    expect((await POST(json({ action: "hide", id }))).status).toBe(400);
    expect((await POST(json({ action: "hide", id, category: "terrorism" }))).status).toBe(200);
    expect((await venuePhotoStore().getById(id))?.moderatorNote).toBe("terrorism");
    expect((await (await GET(wall())).json()).photos).toHaveLength(0);

    // Hiding never deletes: the hidden lane can put it back.
    const hidden = await (await GET(wall("status=hidden"))).json();
    expect(hidden.photos.map((p: { id: string }) => p.id)).toEqual([id]);
    expect((await POST(json({ action: "restore", id }))).status).toBe(200);
    expect((await (await GET(wall())).json()).photos).toHaveLength(1);
  });

  it("keeps the moderator lanes shut to everybody else", async () => {
    expect((await GET(wall("status=reported"))).status).toBe(403);
    expect((await GET(wall("status=hidden"))).status).toBe(403);
  });
});
