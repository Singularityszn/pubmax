import { beforeEach, expect, it, vi } from "vitest";

import { POST as billChecks } from "@/app/api/admin/bill-checks/route";
import { POST as cityEnrichment } from "@/app/api/admin/city-enrichment/route";
import { POST as moderateComment } from "@/app/api/admin/comments/route";
import { POST as createImportNote, PATCH as moderateImportNote } from "@/app/api/admin/import-notes/route";
import { POST as moderateCommunityPrice } from "@/app/api/admin/community-prices/route";
import { POST as moderateAvatar } from "@/app/api/admin/profile-avatars/route";
import { POST as adminSession } from "@/app/api/admin/session/route";
import { POST as verifyPassword } from "@/app/api/auth/change-password/verify/route";
import { DELETE as deleteCheckIn, POST as createCheckIn } from "@/app/api/check-ins/route";
import { DELETE as deleteCrawl, PATCH as updateCrawl } from "@/app/api/crawls/[slug]/route";
import { POST as renameHandle } from "@/app/api/identity/handle/rename/route";
import { POST as writeThread } from "@/app/api/messages/[id]/route";
import { POST as createThread } from "@/app/api/messages/route";
import { POST as actOnRecap, PUT as writeRecap } from "@/app/api/me/pending-plan-recaps/route";
import { POST as writeNotification } from "@/app/api/notifications/route";
import { POST as writeComment } from "@/app/api/pint-drops/comments/route";
import { POST as writeReaction } from "@/app/api/pint-drops/reactions/route";
import { POST as createPintDrop } from "@/app/api/pint-drops/route";
import { POST as followProfile } from "@/app/api/profiles/[handle]/follow/route";
import { DELETE as deletePushToken, POST as createPushToken } from "@/app/api/push-tokens/route";
import { POST as createRound } from "@/app/api/rounds/route";
import { POST as followList } from "@/app/api/saved-pubs/list-follows/route";
import { POST as savePub } from "@/app/api/saved-pubs/route";
import { POST as writeOccupancy } from "@/app/api/venues/[id]/occupancy/route";
import { POST as resolveWanted } from "@/app/api/wanted/resolve/route";
import { __resetPintDrops } from "@/lib/pintDrops";

vi.mock("@/lib/serverEnv", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/serverEnv")>();
  return { ...actual, assertServerEnv: () => {} };
});
vi.mock("@/lib/supabase", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/supabase")>();
  return { ...actual, isSupabaseConfigured: () => false, requiresSupabaseStore: () => false };
});
vi.mock("@/lib/adminAuth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/adminAuth")>();
  return { ...actual, isModerator: () => true };
});
vi.mock("@/lib/authServer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/authServer")>();
  return {
    ...actual,
    callerUserId: async () => "user-1",
    callerAuthIdentity: async () => ({ id: "user-1", email: "drinker@example.test" }),
  };
});

const id = "11111111-1111-4111-8111-111111111111";
const byId = { params: Promise.resolve({ id }) };
const bySlug = { params: Promise.resolve({ slug: "fake-crawl" }) };
const byHandle = { params: Promise.resolve({ handle: "fake-handle" }) };

const routes: ReadonlyArray<[string, string, (request: Request) => Promise<Response>]> = [
  ["POST", "/api/admin/session", adminSession],
  ["POST", "/api/check-ins", createCheckIn],
  ["DELETE", "/api/check-ins", deleteCheckIn],
  ["PATCH", "/api/crawls/fake-crawl", (request) => updateCrawl(request, bySlug)],
  ["DELETE", "/api/crawls/fake-crawl", (request) => deleteCrawl(request, bySlug)],
  ["POST", "/api/messages", createThread],
  ["POST", `/api/messages/${id}`, (request) => writeThread(request, byId)],
  ["POST", "/api/notifications", writeNotification],
  ["POST", "/api/pint-drops", createPintDrop],
  ["POST", "/api/pint-drops/comments", writeComment],
  ["POST", "/api/pint-drops/reactions", writeReaction],
  ["POST", "/api/profiles/fake-handle/follow", (request) => followProfile(request, byHandle)],
  ["POST", "/api/push-tokens", createPushToken],
  ["DELETE", "/api/push-tokens", deletePushToken],
  ["POST", "/api/rounds", createRound],
  ["POST", "/api/saved-pubs", savePub],
  ["POST", "/api/saved-pubs/list-follows", followList],
  ["POST", `/api/venues/${id}/occupancy`, (request) => writeOccupancy(request, byId)],
  ["POST", "/api/wanted/resolve", resolveWanted],
];

beforeEach(() => __resetPintDrops());

it.each(routes)("rejects non-object JSON on %s %s", async (method, path, handle) => {
  for (const body of ["null", "[]", "false", "0", "\"text\""]) {
    const response = await handle(new Request(`http://localhost${path}`, {
      method,
      headers: { "Content-Type": "application/json" },
      body,
    }));

    expect(response.status).toBe(400);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toMatchObject({
      code: path === "/api/admin/session" ? "INVALID_REQUEST" : "MALFORMED_REQUEST",
      retryable: false,
    });
  }
});

const survivingSignedInRoutes: ReadonlyArray<[string, string, (request: Request) => Promise<Response>]> = [
  ["PUT", "/api/me/pending-plan-recaps", writeRecap],
  ["POST", "/api/me/pending-plan-recaps", actOnRecap],
  ["POST", "/api/auth/change-password/verify", verifyPassword],
  ["POST", "/api/identity/handle/rename", renameHandle],
  ["POST", "/api/admin/city-enrichment", cityEnrichment],
  ["POST", "/api/admin/bill-checks", billChecks],
  ["POST", "/api/admin/comments", moderateComment],
  ["POST", "/api/admin/community-prices", moderateCommunityPrice],
  ["POST", "/api/admin/profile-avatars", moderateAvatar],
  ["POST", "/api/admin/import-notes", createImportNote],
  ["PATCH", "/api/admin/import-notes", moderateImportNote],
];

it.each(survivingSignedInRoutes)("returns a 400 error envelope for non-object JSON on %s %s", async (method, path, handle) => {
  for (const body of ["null", "[]", "false", "0", "\"text\""]) {
    const response = await handle(new Request(`http://localhost${path}`, {
      method,
      headers: { "Content-Type": "application/json", "sec-fetch-site": "same-origin" },
      body,
    }));

    expect(response.status).toBe(400);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toMatchObject({
      error: expect.any(String),
      code: path === "/api/me/pending-plan-recaps" ? "INVALID_JSON" : "MALFORMED_REQUEST",
      retryable: false,
    });
  }
});
