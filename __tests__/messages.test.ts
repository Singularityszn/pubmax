import { describe, expect, it } from "vitest";

// Pure model tests — no store, no env, no network. Covers pair normalisation,
// participant check, body validation/cleaning, unread counting, and the @-mention
// linkifier.
import {
  cleanBody,
  linkifyMessageBody,
  normalizePair,
  threadIdentityFromInboxRow,
} from "@/lib/messages";
import { DELETED_USER_LABEL, isDeletedUserHandle } from "@/lib/deletedUser";
import { personLabel, profileHref } from "@/lib/handleDisplay";

describe("league invitations in messages", () => {

  it.each([
    "https://evil.test/social/leagues/join/ABCDEFGH",
    "https://pubmaxxing.com/social/leagues/join/ABCDEFG0",
    "https://pubmaxxing.com/social/leagues/join/ABCDEFGH/extra",
    "https://pubmaxxing.com/social/leagues/join/ABCDEFGH?next=//evil.test",
  ])("keeps unsupported destinations as text: %s", (text) => {
    expect(linkifyMessageBody(text)).toEqual([{ type: "text", text }]);
  });
});

describe("plan invites in messages", () => {
  const token = "693fb655a1c34e7d8b0f2a1c4d5e6f70";
  const link = `https://pubmaxxing.com/invite/${token}`;

  it.each([
    `/invite/${token}`,
    `https://pubmaxxing.com.elsewhere.example/invite/${token}`,
    `http://pubmaxxing.com/invite/${token}`,
    `${link}?rsvp=going`,
    `${link}#anything`,
    `${link}/extra`,
    `${link}${token}`,
    "https://pubmaxxing.com/invite/not-a-token",
  ])("keeps an unsupported destination as text: %s", (text) => {
    expect(linkifyMessageBody(text)).toEqual([{ type: "text", text }]);
  });
});

describe("Social posts in messages", () => {
  const postPath = "/social?post=11111111-1111-4111-8111-111111111111";
  it.each([postPath, `https://pubmaxxing.com${postPath}`])("opens the post from %s", (link) => {
    expect(linkifyMessageBody(`From last night ${link} @sam`)).toEqual([
      { type: "text", text: "From last night " },
      { type: "social-post", href: postPath, text: link },
      { type: "text", text: " " },
      { type: "mention", handle: "sam", raw: "@sam" },
    ]);
  });
});

describe("normalizePair — lexicographic order + validity", () => {
  it("orders a pair the same regardless of argument order", () => {
    const a = normalizePair("ken", "sam");
    const b = normalizePair("sam", "ken");
    expect(a).toEqual({ handleA: "ken", handleB: "sam" });
    expect(a).toEqual(b);
  });
});

describe("cleanBody — free-text trust boundary + cap", () => {
  it("strips angle brackets and collapses whitespace", () => {
    expect(cleanBody("  hi   <script>there</script>  ")).toBe("hi scriptthere/script");
  });
});

// Account deletion (0306) swaps a deleted person's handle in shared rows for a
// marker: "x" and 20 hex characters. No live account can claim that shape.
describe("a deleted person in a shared row", () => {
  const marker = "x0123456789abcdef0123";

  it("reads as a deleted user, with no @ and no profile link", () => {
    expect(isDeletedUserHandle(marker)).toBe(true);
    expect(personLabel(marker)).toBe(DELETED_USER_LABEL);
    expect(profileHref(marker)).toBeNull();
  });
});

describe("thread header naming", () => {

  it("builds group identity from an inbox row only for group rows", () => {
    expect(
      threadIdentityFromInboxRow({
        id: "c4",
        otherHandle: "tom_the_lamb",
        lastAt: "",
        lastFromMe: false,
        unread: 0,
      }),
    ).toBeNull();
    expect(
      threadIdentityFromInboxRow({
        id: "g1",
        kind: "group",
        otherHandle: "sam",
        memberHandles: ["karan", "sam", "maisie"],
        title: "Pub crawl",
        lastAt: "",
        lastFromMe: false,
        unread: 0,
      })?.kind,
    ).toBe("group");
  });
});
