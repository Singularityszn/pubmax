// The WHOLE journey for one owned image, end to end over one fake bucket:
// prepare (real sharp) -> stage -> promote -> serve. The two halves live in
// different lambdas in production and never meet in a test that stubs
// `downloadObject`, so the thing this pins is the SEAM between them - the key
// promote writes, the key serve asks for, and the bytes that survive the round
// trip through a Blob.
//
// A prod avatar uploaded 200 and then served 404 on every read with the DB row
// and the storage object both correct, which is only diagnosable if the seam is
// exercised for real. `__tests__/avatarServeRoute.test.ts` covers the serve
// gates with a stubbed download; this one refuses to stub it.

import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/serverEnv", () => ({ assertServerEnv: () => {} }));

const bucket = vi.hoisted(() => ({
  objects: new Map<string, Buffer>(),
  downloadError: null as { message: string } | null,
  /** Every body the adapter handed storage-js, in call order. */
  bodies: [] as unknown[],
  /** Mangle even a correctly wrapped write, to drive the write-side proof. */
  corruptWrites: false,
}));

vi.mock("@/lib/supabase", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/supabase")>();
  // One fake bucket behind BOTH `supabaseProfileImageStorage` (the writer) and
  // `downloadProfileImageObject` (the reader), so neither half can quietly
  // disagree with the other about the bucket, the key, or the bytes.
  const from = (bucketId: string) => {
    const at = (path: string) => `${bucketId}/${path}`;
    return {
      // The runtime that broke prod, modelled rather than described.
      // `uploadOrUpdate` builds a multipart body for a Blob and ONLY for a
      // Blob; anything else is handed to `fetch` raw, and there the bytes were
      // string-decoded. So a non-Blob body mangles here exactly as it did on
      // Vercel - which is what makes every assertion below a real fence.
      async upload(path: string, body: unknown) {
        bucket.bodies.push(body);
        let bytes =
          body instanceof Blob
            ? Buffer.from(await body.arrayBuffer())
            : Buffer.from(Buffer.from(body as Uint8Array).toString("utf8"), "utf8");
        if (bucket.corruptWrites) bytes = Buffer.from(bytes.toString("utf8"), "utf8");
        bucket.objects.set(at(path), bytes);
        return { data: { path }, error: null };
      },
      async remove(paths: string[]) {
        for (const path of paths) bucket.objects.delete(at(path));
        return { data: [], error: null };
      },
      async createSignedUrl(path: string, ttl: number) {
        if (!bucket.objects.has(at(path))) {
          return { data: null, error: { message: "Object not found" } };
        }
        return { data: { signedUrl: `https://storage.test/${path}?ttl=${ttl}` }, error: null };
      },
      // supabase-js answers a Blob, not a Buffer: the serve path has to get
      // real bytes back out of one.
      async download(path: string) {
        if (bucket.downloadError) return { data: null, error: bucket.downloadError };
        const bytes = bucket.objects.get(at(path));
        if (!bytes) return { data: null, error: { message: "Object not found" } };
        return { data: new Blob([new Uint8Array(bytes)]), error: null };
      },
    };
  };
  return {
    ...actual,
    isSupabaseConfigured: () => true,
    requireSupabaseAdmin: () => ({ storage: { from } }),
  };
});

const limitState = vi.hoisted(() => ({ limited: false }));
vi.mock("@/lib/pintDrops", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/pintDrops")>();
  return { ...actual, isLimited: async () => limitState.limited };
});

import { GET } from "@/app/api/avatar/[profileId]/[generation]/route";
import { __setAvatarServeRouteDepsForTest } from "@/lib/profileImageServeRouteDeps.server";
import {
  prepareProfileImage,
  promoteStagedProfileImage,
  stagePreparedProfileImage,
  supabaseProfileImageStorage,
} from "@/lib/profileImageMedia.server";
import type { ProfileRecord } from "@/lib/profileStore";

const PROFILE_ID = "562db223-41d1-424b-8127-e9eaecb41c5f";
const GENERATION = "e3c3a014-5702-43ab-bc1c-8d6d827fd95b";

async function iphoneShapedPhoto(): Promise<File> {
  // Portrait, over the 512px box, so the resize and the re-encode both run.
  const bytes = await sharp({
    create: { width: 1200, height: 1600, channels: 3, background: "#7d2838" },
  })
    .jpeg()
    .toBuffer();
  return new File([bytes], "face.jpg", { type: "image/jpeg" });
}

/** Everything the upload half writes, with no store in the way. */
async function uploadAvatar(): Promise<{ objectKey: string; bytes: Buffer }> {
  const prepared = await prepareProfileImage(await iphoneShapedPhoto(), "avatar");
  const staged = await stagePreparedProfileImage(
    "avatar",
    PROFILE_ID,
    prepared,
    supabaseProfileImageStorage,
    GENERATION,
  );
  const promoted = await promoteStagedProfileImage(staged, supabaseProfileImageStorage);
  return { objectKey: promoted.objectKey, bytes: promoted.bytes };
}

function approvedProfile(objectKey: string): ProfileRecord {
  return {
    id: PROFILE_ID,
    handle: "karan",
    userId: "user-karan",
    createdAt: "2026-08-10T00:00:00.000Z",
    updatedAt: "2026-08-10T00:00:00.000Z",
    avatarObjectKey: objectKey,
    avatarGeneration: GENERATION,
    avatarModerationState: "approved",
  };
}

/**
 * Everything the logger emitted. `log` splits levels across two console
 * methods on purpose (errors survive stdout filtering), so a test that watched
 * one of them would miss the line it is asserting on.
 */
function captureLog(): () => string {
  const spies = [
    vi.spyOn(console, "log").mockImplementation(() => {}),
    vi.spyOn(console, "error").mockImplementation(() => {}),
  ];
  return () =>
    spies.flatMap((spy) => spy.mock.calls.map(([line]) => String(line))).join("\n");
}

/** The serve route with its REAL download, pointed at the same fake bucket. */
function serve(profile: ProfileRecord): Promise<Response> {
  __setAvatarServeRouteDepsForTest({ getProfileById: async () => profile });
  return GET(new Request(`http://localhost/api/avatar/${PROFILE_ID}/${GENERATION}`), {
    params: Promise.resolve({ profileId: PROFILE_ID, generation: GENERATION }),
  });
}

beforeEach(() => {
  limitState.limited = false;
  bucket.objects.clear();
  bucket.bodies.length = 0;
  bucket.downloadError = null;
  bucket.corruptWrites = false;
  __setAvatarServeRouteDepsForTest(null);
});

afterEach(() => {
  __setAvatarServeRouteDepsForTest(null);
  vi.restoreAllMocks();
});

describe("owned image: upload then serve, over one bucket", () => {
  it("serves the promoted bytes back byte for byte", async () => {
    const { objectKey, bytes } = await uploadAvatar();

    const response = await serve(approvedProfile(objectKey));

    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("image/jpeg");
    const served = Buffer.from(await response.arrayBuffer());
    expect(served.equals(bytes)).toBe(true);
  });
});

// A mangled write answers 200, so nothing upstream noticed for days. Promotion
// now reads its own serving key back, and refuses an upload it could not serve
// while there is still a person on the other end of the request.
describe("promotion proves its own write", () => {
  it("refuses the upload when the stored object is not the JPEG we made", async () => {
    bucket.corruptWrites = true;
    const emitted = captureLog();

    await expect(uploadAvatar()).rejects.toMatchObject({ code: "PROCESSING_FAILED" });

    expect(emitted()).toContain("uploaded_image.write_corrupt");
    expect(emitted()).toContain("ef bf bd");
  });
});
