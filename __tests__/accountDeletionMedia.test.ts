import { createClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ admin: null as ReturnType<typeof createClient> | null }));
vi.mock("@/lib/supabase", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/supabase")>(),
  isSupabaseConfigured: () => true,
  requireSupabaseAdmin: () => {
    if (!state.admin) throw new Error("missing fixture client");
    return state.admin;
  },
}));
vi.mock("@/lib/profileStore", () => ({
  profileStore: () => ({ getByUserId: async () => ({ id: "profile-259", handle: "leaver259" }) }),
}));

import { deleteOwnAccount } from "@/lib/accountDeletion.server";

const TABLES = ["social_post_media", "social_post_media_uploads", "social_video_uploads", "social_post_extra_photos", "social_stories"];
const USER = "00000000-0000-4000-8000-000000000259";
const OTHER = "00000000-0000-4000-8000-000000000260";

beforeEach(() => {
  state.admin = null;
});

function storageFixture(table: string, failLaterPage = false) {
  const stories = Array.from({ length: 1001 }, (_, n) => ({
    id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, kind: n % 2 ? "video" : "photo",
  }));
  const keys = stories.map(({ id, kind }, n) => {
    if (table === "social_stories") return `social-story/${id}/${kind === "photo" ? "image.jpg" : "clip.mp4"}`;
    return table === "social_video_uploads" ? `social-video/${id}/video.mp4` : `social/${String(n).padStart(4, "0")}/image.jpg`;
  });
  const removed = new Set<string>();
  let authDeleted = false;
  const recapDrafts = { owners: [USER, USER, OTHER], refuseDelete: false, ownersAtAuthDelete: [] as string[] };
  state.admin = createClient("https://deletion.example.test", "service-fixture-key", {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: {
      fetch: async (input, init) => {
        const url = new URL(String(input));
        if (url.pathname.startsWith("/rest/v1/rpc/")) return Response.json({ ok: true, crews: 0, released: 0 });
        if (url.pathname === "/rest/v1/pending_plan_recaps" && init?.method === "DELETE") {
          if (recapDrafts.refuseDelete) return Response.json({ message: "drafts unavailable" }, { status: 500 });
          recapDrafts.owners = recapDrafts.owners.filter((owner) => url.searchParams.get("owner_id") !== `eq.${owner}`);
          return new Response(null, { status: 204 });
        }
        if (url.pathname.startsWith("/rest/v1/")) {
          if (url.pathname !== `/rest/v1/${table}`) return Response.json([]);
          const filter = url.searchParams.get(table === "social_stories" ? "id" : "object_key");
          const cursor = filter?.startsWith("gt.") ? filter.slice(3) : undefined;
          const limit = Math.min(1000, Number(url.searchParams.get("limit") ?? 1000));
          if (failLaterPage && cursor !== undefined) {
            return Response.json({ message: "media read unavailable" }, { status: 503, headers: { "Retry-After": "0" } });
          }
          if (table === "social_stories") {
            expect(url.searchParams.get("author_profile_id")).toBe("eq.profile-259");
            expect(url.searchParams.get("order")).toBe("id.asc");
            return Response.json(stories.filter(({ id }) => cursor === undefined || id > cursor).slice(0, limit));
          }
          const ordered = url.searchParams.get("order") === "object_key.asc" ? keys : [...keys].reverse();
          return Response.json(ordered.filter((key) => cursor === undefined || key > cursor).slice(0, limit).map((object_key) => ({ object_key })));
        }
        if (url.pathname.startsWith("/auth/v1/admin/users/")) {
          if (init?.method === "DELETE") {
            authDeleted = true;
            recapDrafts.ownersAtAuthDelete = recapDrafts.owners;
          }
          return Response.json({ id: USER });
        }
        if (url.pathname.startsWith("/storage/v1/object/list/")) return Response.json([]);
        if (url.pathname.startsWith("/storage/v1/object/") && init?.method === "DELETE") {
          expect(authDeleted).toBe(false);
          const body = JSON.parse(String(init.body)) as { prefixes: string[] };
          for (const key of body.prefixes) removed.add(key);
          return Response.json([]);
        }
        throw new Error(`Unexpected deletion request: ${url.pathname}`);
      },
    },
  });
  return { keys, removed, recapDrafts, authDeleted: () => authDeleted };
}

describe("account deletion with the hosted 1000-row response cap", () => {
  it.each(TABLES)("removes every object named by %s before reporting deletion", async (table) => {
    const fixture = storageFixture(table);

    expect(await deleteOwnAccount(USER)).toBe("deleted");

    const expected = fixture.keys.flatMap((key) => table === "social_video_uploads"
      ? [key, key.replace("video.mp4", "clip.mp4"), key.replace("video.mp4", "poster.jpg")]
      : [key, key.replace("image.jpg", "image.staging.jpg")]);
    expect(fixture.removed).toEqual(new Set(expected));
  });

  it("keeps the account and its photos when a later media page fails", async () => {
    const fixture = storageFixture("social_post_media", true);

    expect(await deleteOwnAccount(USER)).toBe("unavailable");

    expect(fixture.authDeleted()).toBe(false);
    expect(fixture.removed.size).toBe(0);
  });
});

describe("the Plan recap drafts of a deleted account", () => {
  it("go before the account does, and a refused clear keeps the account for a retry", async () => {
    const { recapDrafts, authDeleted } = storageFixture("social_post_media");
    recapDrafts.refuseDelete = true;

    expect(await deleteOwnAccount(USER)).toBe("unavailable");
    expect(authDeleted()).toBe(false);

    recapDrafts.refuseDelete = false;
    expect(await deleteOwnAccount(USER)).toBe("deleted");
    expect(authDeleted()).toBe(true);
    expect(recapDrafts.ownersAtAuthDelete).toEqual([OTHER]);
  });
});
