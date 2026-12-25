import { describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ admin: null as unknown }));
vi.mock("@/lib/supabase", () => ({
  requireSupabaseAdmin: () => state.admin,
  STORAGE_BUCKET: "pint-drops",
}));
vi.mock("@/lib/profileStore", () => ({
  profileStore: () => ({ getByUserId: async () => ({ id: "profile", handle: "person" }) }),
}));
vi.mock("@/lib/pendingPlanRecapStore", () => ({ pendingPlanRecapStore: () => ({ clearOwner: async () => {} }) }));
vi.mock("@/lib/profileCoverCleanup.server", () => ({ evidenceCoverKeys: async () => [] }));

import { deleteOwnAccount } from "@/lib/accountDeletion.server";

describe("account deletion object pagination", () => {
  it.each([false, true])("removes every wall and message photo with legacy=%s", async (legacy) => {
    const wall = Array.from({ length: 1001 }, (_, i) => `venue-photos/v/${i}.jpg`);
    const messages = Array.from({ length: 1001 }, (_, i) => `messages/c/${i}.jpg`);
    const remaining = new Set([...wall, ...messages]);
    let deleted = false;
    const bucket = {
      list: async () => ({ data: [], error: null }),
      remove: async (keys: string[]) => {
        for (const key of keys) remaining.delete(key);
        return { error: null };
      },
    };
    state.admin = {
      storage: { from: () => bucket },
      auth: { admin: {
        getUserById: async () => ({ data: { user: { identities: [] } }, error: null }),
        deleteUser: async () => { deleted = true; return { error: null }; },
      } },
      rpc: async () => ({ data: { ok: true, crews: 0, released: 0 }, error: null }),
      from: (table: string) => {
        let primary = false;
        let cursor = "";
        const query = {
          select: () => query,
          update: () => query,
          eq: () => query,
          not: () => query,
          or: () => { primary = true; return query; },
          order: () => query,
          gt: (_column: string, value: string) => { cursor = value; return query; },
          limit: () => query,
          then: (resolve: (value: unknown) => void) => {
            if (table === "messages" && primary && legacy) {
              return resolve({ data: null, error: { code: "42703", message: "sender_profile_id does not exist" } });
            }
            const rows = table === "venue_photos" ? wall.map((object_key) => ({ id: object_key.split("/").pop()!.split(".")[0]!.padStart(5, "0"), object_key }))
              : table === "messages" ? messages.map((attachment_object_key) => ({ id: attachment_object_key.split("/").pop()!.split(".")[0]!.padStart(5, "0"), attachment_object_key })) : [];
            const page = rows.filter((row) => row.id > cursor).slice(0, 1000);
            if (!cursor && page.length === 1000) {
              if (table === "venue_photos") wall.shift();
              if (table === "messages") messages.shift();
            }
            return resolve({ data: page, error: null });
          },
        };
        return query;
      },
    };
    expect(await deleteOwnAccount("user")).toBe("deleted");
    expect(deleted).toBe(true);
    expect(remaining.size).toBe(0);
  });

  it("removes every Plan cover photo across pages", async () => {
    const covers = Array.from({ length: 1001 }, (_, i) => ({ id: String(i).padStart(5, "0"), cover_object_key: `plan-covers/p/${i}.jpg` }));
    const remaining = new Set(covers.map((row) => row.cover_object_key));
    let cleared = false;
    state.admin = {
      storage: { from: () => ({
        list: async () => ({ data: [], error: null }),
        remove: async (keys: string[]) => { for (const key of keys) remaining.delete(key); return { error: null }; },
      }) },
      auth: { admin: {
        getUserById: async () => ({ data: { user: { identities: [] } }, error: null }),
        deleteUser: async () => ({ error: null }),
      } },
      rpc: async () => ({ data: { ok: true, crews: 0, released: 0 }, error: null }),
      from: (table: string) => {
        let cursor = "";
        let updating = false;
        const query = {
          select: () => query,
          update: () => { updating = true; return query; },
          eq: () => query,
          not: () => query,
          or: () => query,
          order: () => query,
          gt: (_column: string, value: string) => { cursor = value; return query; },
          limit: () => query,
          then: (resolve: (value: unknown) => void) => {
            if (updating) cleared = true;
            const rows = table === "plans" && !updating ? covers.filter((row) => row.id > cursor).slice(0, 1000) : [];
            return resolve({ data: rows, error: null });
          },
        };
        return query;
      },
    };
    expect(await deleteOwnAccount("user")).toBe("deleted");
    expect(remaining.size).toBe(0);
    expect(cleared).toBe(true);
  });
});
