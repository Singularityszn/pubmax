import { describe, expect, it } from "vitest";

import {
  socialPostReasonLine,
} from "@/lib/socialPostReason";

describe("why a Social post is in a lane", () => {
  it("says each reason in one plain line", () => {
    const context = { handle: "alice", visibility: "public" as const, areaName: "Camden" };
    expect(socialPostReasonLine("you_follow", context)).toBe("You follow @alice.");
    expect(socialPostReasonLine("mutuals_only", context))
      .toBe("You and @alice follow each other, and this one is for mutuals only.");
    expect(socialPostReasonLine("area_tag", context)).toBe("It's a public post tagged Camden.");
    expect(socialPostReasonLine("area_tag", { ...context, areaName: null }))
      .toBe("It's a public post tagged this area.");
    expect(socialPostReasonLine("across_town", context)).toBe("It's a public post from across town.");
    expect(socialPostReasonLine("own_post", context)).toBe("It's your post. Anyone on Social can see it.");
    expect(socialPostReasonLine("own_post", { ...context, visibility: "friends" }))
      .toBe("It's your post. Only your mutuals can see it.");
    expect(socialPostReasonLine("own_post", { ...context, visibility: "private" }))
      .toBe("It's your post. Only you can see it.");
  });
});
