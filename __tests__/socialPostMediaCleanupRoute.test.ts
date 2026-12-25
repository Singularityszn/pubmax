import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const state = vi.hoisted(() => ({ detached: 0, orphaned: 0 }));
const stories = vi.hoisted(() => ({ fail: false }));
const videos = vi.hoisted(() => ({ calls: 0, fail: false }));

vi.mock("@/lib/socialPostVideoStore", () => ({
  socialPostVideoStore: () => ({ sweepExpiredUploads: async () => {
    videos.calls += 1;
    if (videos.fail) throw new Error("video storage offline");
    return 0;
  } }),
}));

vi.mock("@/lib/socialStoryStore.server", () => ({
  purgeSocialStories: async () => {
    if (stories.fail) throw new Error("storage offline");
    return 0;
  },
}));

vi.mock("@/lib/socialPostMedia.server", () => ({
  purgeDetachedSocialPhotos: async () => { state.detached += 1; return 3; },
  purgeOrphanedSocialPhotoUploads: async () => { state.orphaned += 1; return 2; },
}));

import { GET } from "@/app/api/cron/purge-social-media/route";

beforeEach(() => {
  vi.stubEnv("CRON_SECRET", "cron-secret");
  state.detached = 0;
  state.orphaned = 0;
  stories.fail = false;
  videos.calls = 0;
  videos.fail = false;
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("Social photo cleanup worker", () => {
  it("reconciles detached rows and abandoned upload reservations independently", async () => {
    const denied = await GET(new Request("http://localhost/api/cron/purge-social-media"));
    expect(denied.status).toBe(401);
    const response = await GET(new Request("http://localhost/api/cron/purge-social-media", {
      headers: { Authorization: "Bearer cron-secret" },
    }));
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ ok: true, stories: 0, expiredVideoUploads: 0, detached: 3, orphaned: 2 });
    expect(state).toEqual({ detached: 1, orphaned: 1 });
  });

  it("logs a failed story purge at error level and still cleans up photos", async () => {
    stories.fail = true;
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});

    const response = await GET(new Request("http://localhost/api/cron/purge-social-media", {
      headers: { Authorization: "Bearer cron-secret" },
    }));

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toMatchObject({ ok: false, code: "UNAVAILABLE", retryable: true });
    expect(state).toEqual({ detached: 1, orphaned: 1 });
    const logged = errors.mock.calls.map(([line]) => JSON.parse(String(line)) as { level: string; event: string; detail?: string });
    expect(logged).toContainEqual(expect.objectContaining({
      level: "error",
      event: "social_stories.cleanup_failed",
      detail: "storage offline",
    }));
  });

  it("reports a failed story purge during emergency rollback", async () => {
    vi.stubEnv("PUBMAX_SOCIAL_FRIENDS_LAUNCH", "0");
    stories.fail = true;
    const response = await GET(new Request("http://localhost/api/cron/purge-social-media", {
      headers: { Authorization: "Bearer cron-secret" },
    }));
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ ok: false, code: "UNAVAILABLE", retryable: true });
    expect(state).toEqual({ detached: 0, orphaned: 0 });
  });

  it("still cleans up expired stories and videos during emergency rollback", async () => {
    vi.stubEnv("PUBMAX_SOCIAL_FRIENDS_LAUNCH", "0");

    const response = await GET(new Request("http://localhost/api/cron/purge-social-media", {
      headers: { Authorization: "Bearer cron-secret" },
    }));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, stories: 0, skipped: "social_rollback" });
    expect(videos.calls).toBe(1);
    expect(state).toEqual({ detached: 0, orphaned: 0 });
  });

  it("reports video cleanup failure during emergency rollback", async () => {
    vi.stubEnv("PUBMAX_SOCIAL_FRIENDS_LAUNCH", "0");
    videos.fail = true;
    const response = await GET(new Request("http://localhost/api/cron/purge-social-media", {
      headers: { Authorization: "Bearer cron-secret" },
    }));
    expect(response.status).toBe(503);
    expect(videos.calls).toBe(1);
  });

  it("has an independent production schedule", () => {
    const config = JSON.parse(readFileSync(join(process.cwd(), "vercel.json"), "utf8")) as {
      crons?: Array<{ path?: string }>;
    };
    expect(config.crons?.some((cron) => cron.path === "/api/cron/purge-social-media")).toBe(true);
  });
});
