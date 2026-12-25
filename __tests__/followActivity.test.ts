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

it.each(["profiles", "profile_handle_aliases", "social_blocks", "follows"])("refuses the list when %s cannot be read", async (table) => {
  db.failedTable = table;
  const comment: NotificationDTO = { ...follow("sam"), id: "comment", kind: "comment" };

  await expect(projectFollowActivity("viewer", [follow("sam"), comment])).rejects.toThrow();
});
