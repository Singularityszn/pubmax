// People you may know (lib/peopleYouMayKnow.ts and its server read): only the
// mates of the viewer's mates, never somebody the viewer already follows, and
// never a private, withdrawn or blocked account. Every store is a fake.

import { describe, expect, it } from "vitest";

import { rankMayKnow } from "@/lib/peopleYouMayKnow";
import { readPeopleYouMayKnow, type MayKnowDeps } from "@/lib/peopleYouMayKnow.server";
import type { ProfileRecord } from "@/lib/profileStore";

const request = () => new Request("https://example.test/api/profiles/may-know");

// me <-> amy and me <-> ben are mates. amy's lot: me, cat, dan, eve. ben's lot:
// me, cat, fay. I already follow dan; eve follows me.
const EDGES: Array<[string, string]> = [
  ["me", "amy"], ["amy", "me"], ["me", "ben"], ["ben", "me"],
  ["amy", "cat"], ["cat", "amy"], ["amy", "dan"], ["dan", "amy"], ["amy", "eve"], ["eve", "amy"],
  ["ben", "cat"], ["cat", "ben"], ["ben", "fay"], ["fay", "ben"],
  ["me", "dan"], ["eve", "me"],
];

function deps(overrides: Partial<MayKnowDeps> & { privateHandles?: string[] } = {}): MayKnowDeps {
  const following = (handle: string) => EDGES.filter(([from]) => from === handle).map(([, to]) => to);
  const followers = (handle: string) => EDGES.filter(([, to]) => to === handle).map(([from]) => from);
  const mutuals = (handle: string) => following(handle).filter((other) => followers(handle).includes(other));
  const { privateHandles = [], ...rest } = overrides;
  return {
    viewerProfile: async () => ({ id: "p-me", handle: "me" }) as ProfileRecord,
    follows: {
      listFollowing: async (handle) => following(handle),
      listFollowers: async (handle) => followers(handle),
      mutualsAmong: async (handles) => new Map(handles.map((handle) => [handle, mutuals(handle)])),
    },
    withdrawn: async () => new Set(),
    profiles: async (handles) => new Map(handles.map((handle) => [
      handle,
      {
        id: `p-${handle}`,
        handle,
        visibility: privateHandles.includes(handle) ? "private" : "public",
      } as ProfileRecord,
    ])),
    blocksBetween: async () => () => false,
    ...rest,
  };
}

describe("rankMayKnow", () => {
  it("ranks friends of friends by shared friends and skips the viewer, friends and follows", () => {
    expect(
      rankMayKnow({
        viewer: "me",
        mates: ["amy", "ben"],
        matesOfMates: new Map([
          ["amy", ["me", "ben", "cat", "dan", "eve"]],
          ["ben", ["me", "amy", "cat", "fay"]],
        ]),
        viewerFollowing: ["amy", "ben", "dan"],
      }),
    ).toEqual([
      { handle: "cat", via: ["amy", "ben"] },
      { handle: "eve", via: ["amy"] },
      { handle: "fay", via: ["ben"] },
    ]);
  });
});

describe("readPeopleYouMayKnow", () => {
  it("refuses a caller with no handle", async () => {
    const result = await readPeopleYouMayKnow(request(), deps({ viewerProfile: async () => null }));
    expect(result).toMatchObject({ ok: false, status: 401 });
  });

  it("leaves out private, withdrawn and blocked accounts", async () => {
    const result = await readPeopleYouMayKnow(
      request(),
      deps({
        privateHandles: ["cat"],
        withdrawn: async (handles) => new Set(handles.filter((handle) => handle === "eve")),
        blocksBetween: async () => (_viewer, other) => other === "p-fay",
      }),
    );
    expect(result).toEqual({ ok: true, people: [] });
  });

  it("does not suggest through a withdrawn friend", async () => {
    const result = await readPeopleYouMayKnow(
      request(),
      deps({ withdrawn: async (handles) => new Set(handles.filter((handle) => handle === "ben")) }),
    );
    expect(result.ok && result.people.map((person) => person.handle)).toEqual(["cat", "eve"]);
    expect(result.ok && result.people[0]?.via).toEqual(["amy"]);
  });

  it("checks the next group for withdrawals before filling the last place", async () => {
    const mates = Array.from({ length: 33 }, (_, index) => `mate${String(index).padStart(2, "0")}`);
    const hidden = new Set(["mate00", "mate30"]);
    const result = await readPeopleYouMayKnow(request(), deps({
      follows: {
        listFollowing: async () => [...mates].reverse(),
        listFollowers: async () => mates,
        mutualsAmong: async (handles) => new Map(handles.map((mate) => [mate, ["cat"]])),
      },
      withdrawn: async (handles) => new Set(handles.filter((handle) => hidden.has(handle))),
    }));
    expect(result.ok && result.people[0]?.via).toEqual([...mates.slice(1, 30), "mate31"]);
  });

  it.each([
    ["p-me", "p-amy"],
    ["p-amy", "p-me"],
  ])("does not suggest through a block from %s to %s", async (blocker, blocked) => {
    const result = await readPeopleYouMayKnow(
      request(),
      deps({
        blocksBetween: async () => (first, second) =>
          (first === blocker && second === blocked) || (second === blocker && first === blocked),
      }),
    );
    expect(result).toEqual({
      ok: true,
      people: [
        { handle: "cat", via: ["ben"], relation: "none" },
        { handle: "fay", via: ["ben"], relation: "none" },
      ],
    });
  });

  it("removes blocked shared links before ranking", async () => {
    const result = await readPeopleYouMayKnow(
      request(),
      deps({
        blocksBetween: async () => (first, second) => first === "p-amy" && ["p-cat", "p-eve"].includes(second),
      }),
    );
    expect(result).toEqual({
      ok: true,
      people: [
        { handle: "cat", via: ["ben"], relation: "none" },
        { handle: "fay", via: ["ben"], relation: "none" },
      ],
    });
  });
});
