import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  usePathname: () => "/social",
  useRouter: () => ({ prefetch: () => undefined }),
  useSearchParams: () => new URLSearchParams(),
}));

import {
  SocialPostCard,
} from "@/app/social/SocialPageClient";
import type { SocialPostDTO } from "@/lib/socialPosts";

const protectedPost: SocialPostDTO = {
  id: "11111111-1111-4111-8111-111111111111",
  kind: "standard",
  visibility: "friends",
  body: "A protected post body",
  area: "camden",
  venueId: "venue-a",
  venueProjected: true,
  hashtags: ["quietpint"],
  commentPolicy: "open",
  nameHidden: false,
  photo: null,
  moderationState: "approved",
  featureRequest: null,
  revision: 0,
  mutationVersion: 0,
  editedAt: null,
  createdAt: "2026-08-05T12:00:00.000Z",
  updatedAt: "2026-08-05T12:00:00.000Z",
  author: { handle: "alice" },
  ownedByViewer: true,
  venueName: "The Test Arms",
};

describe("verified Social post card", () => {

  it("says why a post is in the lane, folded shut and with no control on the card", () => {
    const theirs = { ...protectedPost, ownedByViewer: false };
    const html = renderToStaticMarkup(
      createElement(SocialPostCard, { post: theirs, lane: "following" }),
    );

    expect(html).toContain('<details class="socialPostWhy">');
    expect(html).toContain("<summary>Why this post?</summary>");
    expect(html).toContain("You and @alice follow each other, and this one is for mutuals only.");
    expect(html).toContain("Newest first. We don&#x27;t rank posts by likes, and nobody can pay to be here.");
    expect(html).toContain("Mute or block someone on their profile to stop seeing their posts.");
    expect(html).not.toContain("<button");
    expect(html).not.toContain("For You");

    const own = renderToStaticMarkup(
      createElement(SocialPostCard, { post: protectedPost, lane: "following" }),
    );
    expect(own).toContain("It&#x27;s your post. Only your mutuals can see it.");
    expect(own).not.toContain("Mute or block");

    const nearby = renderToStaticMarkup(
      createElement(SocialPostCard, { post: { ...theirs, visibility: "public" }, lane: "nearby" }),
    );
    expect(nearby).toContain("It&#x27;s a public post tagged Camden.");
  });
});

describe("Social post card, photo-app layout", () => {

  it("drops the score when the venue is not projected to the viewer", () => {
    const html = renderToStaticMarkup(
      createElement(SocialPostCard, {
        post: { ...protectedPost, venueProjected: false, venueName: "The Proof Arms", review: { rating: 2 } },
      }),
    );
    expect(html).not.toContain("out of 5");
    expect(html).not.toContain("The Proof Arms");
  });
});
