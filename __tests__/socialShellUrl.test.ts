import { describe, expect, it } from "vitest";

import {
  parseSocialShellSearch,
  socialFeedRequestHref,
} from "@/lib/socialShell";

describe("Social shell URL state", () => {
  it("allows Nearby to wait for a listed area without authorising a read", () => {
    expect(parseSocialShellSearch("feed=nearby")).toEqual({
      valid: true,
      tab: "posts",
      feed: "nearby",
      area: null,
    });
    expect(
      socialFeedRequestHref({
        valid: true,
        tab: "posts",
        feed: "nearby",
        area: null,
      }),
    ).toBeNull();
  });

  it.each([
    "tab=unknown",
    "feed=ranked",
    "area=camden",
    "feed=nearby&area=not-a-listed-area",
    "tab=discover&feed=following",
    "tab=discover&area=camden",
    "feed=nearby&feed=discover",
    "tab=discover&tab=discover",
    "cursor=private-cursor",
    "handle=alice",
    "lat=51.5&lng=-0.1",
  ])("fails closed for %s", (search) => {
    expect(parseSocialShellSearch(search)).toEqual({
      valid: false,
      tab: "posts",
      feed: "following",
      area: null,
    });
  });
});
