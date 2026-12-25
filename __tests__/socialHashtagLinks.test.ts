import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  usePathname: () => "/social",
  useRouter: () => ({ prefetch: () => undefined, push: () => undefined }),
  useSearchParams: () => new URLSearchParams(),
}));

import {
  parseSocialShellSearch,
  socialFeedRequestHref,
} from "@/lib/socialShell";

describe("the tag in the Social address", () => {
  it("reads a tag on Across town only, and carries it to the feed request", () => {
    const state = parseSocialShellSearch("feed=discover&tag=%23Camden");
    expect(state).toMatchObject({ valid: true, tab: "posts", feed: "discover", tag: "camden" });
    expect(socialFeedRequestHref(state)).toBe("/api/social/posts?lane=discover&tag=camden&limit=20");
    expect(parseSocialShellSearch("feed=nearby&tag=camden").valid).toBe(false);
    expect(parseSocialShellSearch("tag=camden").valid).toBe(false);
    expect(parseSocialShellSearch("feed=discover&tag=no%20way").valid).toBe(false);
  });
});
