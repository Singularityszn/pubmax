// A starter pack may only ever contain people who are already here.
//
// Everything below is one claim in four parts: a pack is built from real
// claimed accounts, a deleted account leaves it, a pack too thin to be an
// introduction does not show at all, and a borough pack places somebody only
// where their own public words placed them. There is no seeded member, no house
// account and no inferred borough anywhere in this policy, and these cases are
// what stops one appearing later.

import { describe, expect, it } from "vitest";

import {
  selectBoroughPackMembers,
  selectFoundingPackMembers,
  starterPackFollowSummary,
  type StarterPackCandidate,
  type StarterPackFollowResult,
} from "@/lib/starterPacks";

function candidate(
  handle: string,
  overrides: Partial<StarterPackCandidate> = {},
): StarterPackCandidate {
  return {
    handle,
    claimed: true,
    tombstoned: false,
    ...overrides,
  };
}

describe("who a pack may contain", () => {
  it("drops a tombstoned account from a borough pack and the founders alike", () => {
    const gone = candidate("gone", {
      homeCity: "Camden",
      foundingMemberNumber: 2,
      tombstoned: true,
    });
    expect(
      selectBoroughPackMembers([candidate("ada", { homeCity: "Camden" }), gone], "Camden"),
    ).toHaveLength(1);
    expect(
      selectFoundingPackMembers([
        candidate("ada", { foundingMemberNumber: 1 }),
        gone,
      ]).map((member) => member.handle),
    ).toEqual(["ada"]);
  });

  // A BOROUGH PACK'S MEMBERSHIP IS THE DISCLOSURE. `homeCity` is one of the
  // fields a private account withholds, and this pack's own heading says the
  // borough, so placing a private account under "Drinkers of Camden"
  // republishes the words they asked us to hold back through a surface that
  // never reads their profile at all. The founding pack keeps them, because a
  // founding number is public by design and already printed on a public wall.
  it("keeps a private account out of a borough pack and in the founders", () => {
    const quiet = candidate("quiet", {
      homeCity: "Camden",
      visibility: "private",
      foundingMemberNumber: 3,
    });
    expect(
      selectBoroughPackMembers(
        [candidate("ada", { homeCity: "Camden" }), quiet],
        "Camden",
      ).map((member) => member.handle),
    ).toEqual(["ada"]);
    expect(
      selectFoundingPackMembers([quiet]).map((member) => member.handle),
    ).toEqual(["quiet"]);
  });

  it("carries the founding mark onto a member and nothing private with it", () => {
    const [member] = selectFoundingPackMembers([
      candidate("ada", {
        foundingMemberNumber: 3,
        displayName: "Ada",
        avatarUrl: "/api/avatar/id/2",
      }),
    ]);
    expect(member).toEqual({
      handle: "ada",
      displayName: "Ada",
      avatarUrl: "/api/avatar/id/2",
      foundingMemberNumber: 3,
    });
  });
});

describe("what a follow-all is allowed to claim", () => {
  function results(
    ...outcomes: StarterPackFollowResult["outcome"][]
  ): StarterPackFollowResult[] {
    return outcomes.map((outcome, index) => ({
      handle: `drinker${index}`,
      outcome,
    }));
  }

  it("names a member who is gone rather than calling it a failure", () => {
    expect(
      starterPackFollowSummary(results("followed", "unavailable", "followed")),
    ).toBe("Following 2 of 3. 1 is no longer here.");
    expect(
      starterPackFollowSummary(results("followed", "unavailable", "failed", "unavailable")),
    ).toBe("Following 1 of 4. 1 didn't go through. 2 are no longer here.");
  });
});
