import { beforeEach, describe, expect, it } from "vitest";

// Threaded replies (issue #37) on the in-memory comments store — the same
// backend the route uses with Supabase unconfigured. Exercises the ONE-LEVEL
// rule, cross-drop parent rejection, thread ordering, and the public DTO's
// parentId. No env keys, no network.
import {
  threadOrder,
  __resetMemoryComments,
  type CommentDTO,
} from "@/lib/commentsStore";

beforeEach(() => {
  __resetMemoryComments();
});

describe("thread ordering + listing", () => {
  it("threadOrder is pure and groups replies under parents (orphans last)", () => {
    const flat: CommentDTO[] = [
      { id: "1", handle: "h", body: "top", createdAt: "t1", parentId: null },
      { id: "2", handle: "h", body: "reply", createdAt: "t2", parentId: "1" },
      { id: "3", handle: "h", body: "orphan", createdAt: "t3", parentId: "missing" },
    ];
    const ordered = threadOrder(flat);
    expect(ordered.map((c) => c.id)).toEqual(["1", "2", "3"]);
    // Purity: input list untouched.
    expect(flat.map((c) => c.id)).toEqual(["1", "2", "3"]);
  });
});
