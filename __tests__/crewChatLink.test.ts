import { describe, expect, it } from "vitest";

import { cleanCrewChatLink, parseCrewChat } from "@/lib/crewChatLink";

describe("crew chat links", () => {
  it("preserves the invite fragment and query in a normal HTTPS link", () => {
    expect(cleanCrewChatLink("  https://chat.example.test/join?group=example#fake-invite  "))
      .toBe("https://chat.example.test/join?group=example#fake-invite");
  });

  it.each([
    "http://chat.example.test/join",
    "//chat.example.test/join",
    "javascript:alert(1)",
    "https://fake-user@chat.example.test/join",
    "https://chat.example.test/\njoin",
    "https://chat.example.test/\\" + "join",
  ])("rejects an unsafe or ambiguous link (%s)", (value) => {
    expect(cleanCrewChatLink(value)).toBeNull();
  });

  it("accepts an unset link and requires a usable revision", () => {
    expect(parseCrewChat({ url: null, revision: 0 })).toEqual({ url: null, revision: 0 });
    expect(parseCrewChat({ url: null, revision: -1 })).toBeUndefined();
    expect(parseCrewChat({ url: "javascript:alert(1)", revision: 1 })).toBeUndefined();
  });
});
