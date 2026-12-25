import { beforeEach, describe, expect, it } from "vitest";

// Exercise the in-memory comments store directly — no live Supabase, no env
// keys. This is the same backend the route uses when Supabase is unconfigured,
// and its DTO-mapping / visibility / validation guarantees mirror the Supabase
// path (the two share toDTO + cleanComment).
import {
  cleanComment,
  memoryCommentsStore,
  __addMemoryCommentForTest,
  __resetMemoryComments,
} from "@/lib/commentsStore";

const DROP = "drop-1";
const ACTOR = "actor-hash-abc";

function add(body: string, handle = "ale") {
  return memoryCommentsStore.addComment({
    pintDropId: DROP,
    handle,
    body,
    actorHash: ACTOR,
  });
}

beforeEach(() => {
  __resetMemoryComments();
});

describe("public DTO shape — never leaks actor_hash or status", () => {
  it("addComment returns ONLY { id, handle, body, createdAt, parentId }", async () => {
    const dto = await add("a comment");
    // parentId (issue #37) is the one added field — thread shape, never sensitive.
    expect(Object.keys(dto).sort()).toEqual(
      ["body", "createdAt", "handle", "id", "parentId"].sort(),
    );
    expect(dto).not.toHaveProperty("actor_hash");
    expect(dto).not.toHaveProperty("actorHash");
    expect(dto).not.toHaveProperty("status");
    expect(dto).not.toHaveProperty("pint_drop_id");
    // The fields it DOES expose are the ones we asked for.
    expect(dto.handle).toBe("ale");
    expect(dto.body).toBe("a comment");
    expect(typeof dto.id).toBe("string");
    expect(typeof dto.createdAt).toBe("string");
    expect(dto.parentId).toBeNull(); // top-level by default
  });
});

describe("cleanComment — server-authoritative validation of untrusted input", () => {
  it("strips inline HTML angle brackets from the body", () => {
    const result = cleanComment("ale", "great <script>alert(1)</script> pint");
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.body).not.toContain("<");
      expect(result.body).not.toContain(">");
      expect(result.body).toContain("script"); // text kept, tags stripped
    }
  });
});
