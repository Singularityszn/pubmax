import { beforeEach, describe, expect, it } from "vitest";

// Exercise the in-memory comments store directly — no live Supabase, no env
// keys. This is the same backend the route uses when Supabase is unconfigured,
// and its DTO-mapping / visibility / validation guarantees mirror the Supabase
// path (the two share toDTO + cleanComment).
import {
  cleanComment,
  memoryCommentsStore,
  MAX_BODY,
  MAX_COMMENTS,
  __addMemoryCommentForTest,
  __resetMemoryComments,
  type CommentDTO,
} from "@/lib/commentsStore";
import { defined } from "@/__tests__/helpers/defined";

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

  it("listComments DTOs never carry actor_hash or status", async () => {
    await add("one");
    const [dto] = await memoryCommentsStore.listComments(DROP);
    expect(Object.keys(defined(dto)).sort()).toEqual(
      ["body", "createdAt", "handle", "id", "parentId"].sort(),
    );
    expect(dto).not.toHaveProperty("actor_hash");
    expect(dto).not.toHaveProperty("status");
  });
});

describe("visibility — hidden/pending comments are never returned", () => {
  it("omits a hidden comment from the public list", async () => {
    await add("visible one");
    __addMemoryCommentForTest(DROP, {
      handle: "mod",
      body: "hidden one",
      actorHash: ACTOR,
      status: "hidden",
    });
    await add("visible two");

    const bodies = (await memoryCommentsStore.listComments(DROP)).map((c) => c.body);
    expect(bodies).toEqual(["visible one", "visible two"]);
    expect(bodies).not.toContain("hidden one");
  });

  it("omits a pending comment from the public list", async () => {
    __addMemoryCommentForTest(DROP, {
      handle: "mod",
      body: "pending one",
      actorHash: ACTOR,
      status: "pending",
    });
    await add("visible");

    const bodies = (await memoryCommentsStore.listComments(DROP)).map((c) => c.body);
    expect(bodies).toEqual(["visible"]);
  });
});

describe("cleanComment — server-authoritative validation of untrusted input", () => {
  it("rejects an empty or whitespace-only body", () => {
    expect(cleanComment("ale", "")).toEqual({ ok: false, error: expect.any(String) });
    expect(cleanComment("ale", "   ")).toMatchObject({ ok: false });
  });

  it("rejects a missing handle", () => {
    expect(cleanComment("", "hi there")).toMatchObject({ ok: false });
    expect(cleanComment("   ", "hi there")).toMatchObject({ ok: false });
  });

  it("rejects a body that cleans down to empty (HTML-only)", () => {
    // "<>" strips to nothing → treated as empty, not stored.
    expect(cleanComment("ale", "<>")).toMatchObject({ ok: false });
  });

  it("strips inline HTML angle brackets from the body", () => {
    const result = cleanComment("ale", "great <script>alert(1)</script> pint");
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.body).not.toContain("<");
      expect(result.body).not.toContain(">");
      expect(result.body).toContain("script"); // text kept, tags stripped
    }
  });

  it("strips control characters and collapses whitespace", () => {
    const result = cleanComment("ale", "line\u0000one\ttwo   three");
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.body).not.toMatch(/[\u0000-\u001f\u007f]/);
      expect(result.body).toBe("line one two three");
    }
  });

  it("caps an oversized body at MAX_BODY characters", () => {
    const result = cleanComment("ale", "x".repeat(MAX_BODY + 250));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.body.length).toBe(MAX_BODY);
  });
});

describe("list length is hard-capped at MAX_COMMENTS", () => {
  it("never returns more than MAX_COMMENTS comments", async () => {
    for (let i = 0; i < MAX_COMMENTS + 15; i++) {
      // Seed directly so we don't route each add through the (unrelated here)
      // rate limiter; the store itself must cap the read.
      __addMemoryCommentForTest(DROP, {
        handle: "ale",
        body: `comment ${i}`,
        actorHash: ACTOR,
        status: "visible",
      });
    }
    const list: CommentDTO[] = await memoryCommentsStore.listComments(DROP);
    expect(list.length).toBe(MAX_COMMENTS);
  });
});
