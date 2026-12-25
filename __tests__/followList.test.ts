import { describe, expect, it } from "vitest";

import {
  followListHandleSet,
} from "@/lib/followList";

describe("followListHandleSet", () => {
  it("holds handles, so a relation lookup on an enriched body answers", () => {
    // THE DEFECT: a caller stuffed the enriched rows straight into a Set, so the
    // set held objects and every `has()` answered false. A person the viewer
    // already follows was then offered a plain Follow button.
    const set = followListHandleSet([
      { handle: "Sam", displayName: "Sam I Am", avatarUrl: "/api/avatar/p1/g1" },
      { handle: "lee" },
    ]);
    expect(set.has("sam")).toBe(true);
    expect(set.has("lee")).toBe(true);
    expect(set.size).toBe(2);
  });

  it("drops junk rows rather than holding an empty handle", () => {
    const set = followListHandleSet([null, {}, "   ", { handle: "" }, "sam"]);
    expect([...set]).toEqual(["sam"]);
  });
});
