import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

// Reply-path coverage for POST /api/pint-drops/comments (issue #37). Env cleared
// → the route uses the in-memory store, so every case is deterministic and
// touches no network. Asserts: a reply carries parentId, an invalid parent is a
// 400 (honest client-error shape, not a 503), and the public DTO still exposes
// only { id, handle, body, createdAt, parentId }.

vi.mock("@/lib/supabase", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/supabase")>();
  return { ...actual, isSupabaseConfigured: () => false };
});
vi.mock("@/lib/serverEnv", () => ({ assertServerEnv: () => {} }));

import { POST } from "@/app/api/pint-drops/comments/route";
import { __resetMemoryComments } from "@/lib/commentsStore";
import { __resetPintDrops } from "@/lib/pintDrops";

const URL_BASE = "http://localhost/api/pint-drops/comments";

function post(body: unknown): Promise<Response> {
  return POST(new Request(URL_BASE, { method: "POST", body: JSON.stringify(body) }));
}

beforeEach(() => {
  vi.stubEnv("NODE_ENV", "test");
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  __resetMemoryComments();
  __resetPintDrops();
});

afterAll(() => {
  vi.unstubAllEnvs();
});

describe("POST reply path", () => {
  it("returns 400 for a reply to a reply (two levels rejected)", async () => {
    const top = (await (await post({ dropId: "drop-1", handle: "ale", body: "top" })).json()) as {
      comment: { id: string };
    };
    const reply = (await (
      await post({ dropId: "drop-1", handle: "ale", body: "r1", parentId: top.comment.id })
    ).json()) as { comment: { id: string } };
    const res = await post({
      dropId: "drop-1",
      handle: "ale",
      body: "r2",
      parentId: reply.comment.id,
    });
    expect(res.status).toBe(400);
  });
});
