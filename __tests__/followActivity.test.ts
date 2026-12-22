import { createClient } from "@supabase/supabase-js";
import { beforeEach, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  rows: { profiles: [] } as Record<string, Record<string, unknown>[]> & { profiles: Record<string, unknown>[] },
  requests: [] as URL[],
  failedTable: "",
}));

vi.mock("@/lib/supabase", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/supabase")>();
  const client = createClient("https://activity.test", "test-key", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: async (input) => {
        const url = new URL(String(input));
        db.requests.push(url);
        const table = url.pathname.split("/").at(-1)!;
        if (table === db.failedTable) {
          return Response.json({ message: "Storage unavailable" }, { status: 500 });
        }
        const rows = (db.rows[table] ?? []).filter((row) => {
          return [...url.searchParams].every(([column, filter]) => {
            if (!filter.startsWith("eq.") && !filter.startsWith("in.(")) return true;
            const value = column.split(".").reduce<unknown>((item, key) =>
              (item as Record<string, unknown> | undefined)?.[key], row);
            return filter.startsWith("eq.")
              ? value === filter.slice(3)
              : filter.slice(4, -1).split(",").includes(String(value));
          });
        });
        return Response.json(rows);
      },
    },
  });
  return {
    ...actual,
    isSupabaseConfigured: () => true,
    requireSupabaseAdmin: () => client,
    getSupabaseAdmin: () => client,
  };
});

import { __resetMemoryProfileWithdrawals } from "@/lib/accountPublicAccess.server";
import { projectFollowActivity } from "@/lib/followActivity.server";
import type { NotificationDTO } from "@/lib/notifications";

function follow(actorHandle: string): NotificationDTO {
  return { id: actorHandle, actorHandle, kind: "follow", createdAt: "2026-12-02T12:00:00Z", read: false };
}

beforeEach(() => {
  __resetMemoryProfileWithdrawals();
  db.rows = { profiles: [{ id: "viewer-id", handle: "viewer" }] };
  db.requests = [];
  db.failedTable = "";
});

it("projects 100 current and historical actors with at most two identity reads", async () => {
  const actors = Array.from({ length: 100 }, (_, index) => `actor${index}`);
  db.rows.profiles.push(...actors.slice(0, 50).map((handle) => ({ id: handle, handle })));
  db.rows.profile_handle_aliases = actors.slice(50).map((handle) => ({
    handle, profile_id: handle, profiles: { handle: `${handle}_now` },
  }));
  const current = [...actors.slice(0, 50), ...actors.slice(50).map((handle) => `${handle}_now`)];
  db.rows.follows = current.map((handle) => ({ followee_id: "viewer-id", follower: { handle } }));

  const result = await projectFollowActivity("viewer", actors.map(follow));

  expect(result.map((item) => [item.actorHandle, item.followRelation])).toEqual(
    current.map((handle) => [handle, "follows_you"]),
  );
  const identityReads = db.requests.filter((url) =>
    url.pathname.endsWith("/profile_handle_aliases") ||
    (url.pathname.endsWith("/profiles") && url.searchParams.get("handle") !== "eq.viewer"));
  expect(identityReads.length).toBeLessThanOrEqual(2);
});

it("prefers a current handle over a historical alias", async () => {
  db.rows.profiles.push({ id: "sam-id", handle: "sam" });
  db.rows.profile_handle_aliases = [{ handle: "sam", profile_id: "other-id", profiles: { handle: "other" } }];
  db.rows.follows = [
    { followee_id: "viewer-id", follower: { handle: "sam" } },
    { follower_id: "viewer-id", followee: { handle: "sam" } },
  ];

  expect(await projectFollowActivity("viewer", [follow("sam")])).toEqual([
    { ...follow("sam"), followRelation: "mates" },
  ]);
});

it.each(["outgoing", "incoming", "withdrawn"])("hides a renamed actor after %s exclusion", async (exclusion) => {
  db.rows.profile_handle_aliases = [{ handle: "sam", profiles: { handle: "sam2" } }];
  db.rows.follows = [{ followee_id: "viewer-id", follower: { handle: "sam2" } }];
  db.rows.social_blocks = exclusion === "withdrawn" ? [] : [{
    actor: { handle: "sam2" },
    [exclusion === "outgoing" ? "blocker_profile_id" : "blocked_profile_id"]: "viewer-id",
  }];
  db.rows.public_withdrawn_profiles = exclusion === "withdrawn" ? [{ profile_id: "sam-id", handle: "sam2" }] : [];

  expect(await projectFollowActivity("viewer", [follow("sam")])).toEqual([]);
});

it.each([
  { renamed: false, mutual: false },
  { renamed: false, mutual: true },
  { renamed: true, mutual: false },
  { renamed: true, mutual: true },
])("keeps deleted follower history without actions ($renamed, $mutual)", async ({ renamed, mutual }) => {
  const handle = renamed ? "sam2" : "sam";
  const profile = { handle, tombstoned_at: "2026-12-02T13:00:00Z" };
  if (renamed) {
    db.rows.profile_handle_aliases = [{ handle: "sam", profiles: profile }];
  } else {
    db.rows.profiles.push({ id: "sam-id", ...profile });
  }
  db.rows.follows = [{ followee_id: "viewer-id", follower: { handle } }];
  if (mutual) db.rows.follows.push({ follower_id: "viewer-id", followee: { handle } });

  expect(await projectFollowActivity("viewer", [follow("sam")])).toEqual([
    { ...follow("sam"), actorHandle: handle },
  ]);
});

it.each(["profiles", "profile_handle_aliases", "social_blocks", "follows"])("refuses the list when %s cannot be read", async (table) => {
  db.failedTable = table;
  const comment: NotificationDTO = { ...follow("sam"), id: "comment", kind: "comment" };

  await expect(projectFollowActivity("viewer", [follow("sam"), comment])).rejects.toThrow();
});
