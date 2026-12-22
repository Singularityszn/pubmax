// The points read (lib/points.server.ts): what each record earns, who may
// read the breakdown, and what a failed store does to the total. Every store
// is a fake, so the breakdown is the whole of the proof.

import { promises as fs } from "node:fs";

import { describe, expect, it, vi } from "vitest";

import { readPointsBreakdown, readPointsStanding, readProfilePoints, type PointsDeps } from "@/lib/points.server";
import type { ProfileRecord } from "@/lib/profileStore";
import { resetVenueAliasesForTests } from "@/lib/venueAliases";
import * as venueIndex from "@/lib/venueIndex";
import { readPlanActivityDates } from "@/lib/planPoints.server";
import { memoryPlans } from "@/lib/planMemory.server";

const OWNER = { id: "p-owner", handle: "owner", userId: "u-owner", visibility: "public" } as ProfileRecord;
const OTHER = { id: "p-other", handle: "other", userId: "u-other", visibility: "public" } as ProfileRecord;

function deps(caller: string | null, overrides: Partial<PointsDeps> = {}): PointsDeps {
  const profiles = new Map([
    [OWNER.handle, OWNER],
    [OTHER.handle, OTHER],
  ]);
  return {
    verifyCaller: async () => caller,
    profiles: {
      getByHandle: async (handle) => profiles.get(handle) ?? null,
      getByUserId: async (userId) => [...profiles.values()].find((row) => row.userId === userId) ?? null,
    },
    withdrawn: async () => false,
    // A merged id counts as the pub it names now.
    venueAliases: async () => (venueId) => (venueId === "anchor-old" ? "anchor" : venueId),
    drops: async () => [
      { venueId: "mitre", createdAt: "2026-09-01T19:00:00Z", priced: false, checked: false },
      { venueId: "anchor-old", createdAt: "2026-11-02T20:00:00Z", priced: false, checked: false },
      { venueId: "lamb", createdAt: "2026-10-05T19:00:00.000Z", priced: true, checked: true },
      { venueId: "lamb", createdAt: "2026-10-06T19:00:00.000Z", priced: true, checked: false },
      { venueId: "stars", createdAt: "2026-10-07T19:00:00.000Z", priced: false, checked: false },
    ],
    addedPubs: async () => 1,
    fixedPubs: async () => 2,
    drinkReviews: async () => 2,
    pubReviews: async () => 0,
    memories: async () => [],
    planActivity: async () => ({ hosted: [], joined: [] }),
    londonDistricts: async () =>
      new Map([
        ["WC1", ["lamb", "mitre", "anchor"]],
        ["SE1", ["anchor", "george", "market"]],
      ]),
    challenges: async () => new Map(),
    ...overrides,
  };
}

const request = () => new Request("https://example.test/api/profiles/owner/points");

function line(breakdown: Awaited<ReturnType<typeof readPointsBreakdown>>, key: string) {
  return breakdown.lines.find((entry) => entry.key === key);
}

describe("readPointsBreakdown", () => {
  it.each([
    ["displayName", "displayName"], ["homeCity", "homeCity"],
    ["bio", "bio"], ["favouriteDrink", "favouriteDrink"],
    ["interests", "interests"], ["workplace", "workplace"],
  ] as const)("counts %s once from current profile state", async (field, key) => {
    const records = deps("u-owner");
    records.profiles.getByUserId = async () => { throw new Error("the owner already carries the profile"); };
    const first = await readPointsBreakdown({ ...OWNER, [field]: "filled" }, records);
    expect(first.status).toBe("ready");
    expect(line(first, key)).toMatchObject({ count: 1, points: 1 });
    expect(line(await readPointsBreakdown({ ...OWNER, [field]: "" }, records), key)).toMatchObject({ count: 0, points: 0 });
    expect(line(await readPointsBreakdown({ ...OWNER, [field]: "filled again" }, records), key)).toMatchObject({ count: 1, points: 1 });
  });

  it("counts an account and its claimed handle once", async () => {
    const breakdown = await readPointsBreakdown(OWNER, deps("u-owner"));
    expect(line(breakdown, "account")).toMatchObject({ count: 1, points: 1 });
    expect(line(breakdown, "handle")).toMatchObject({ count: 1, points: 1 });
  });

  it("counts an account without inventing a handle or profile fields", async () => {
    const breakdown = await readPointsBreakdown({ handle: "", userId: "u-owner" }, deps("u-owner"));
    expect(line(breakdown, "account")?.points).toBe(1);
    expect(line(breakdown, "handle")?.points).toBe(0);
    expect(line(breakdown, "bio")?.points).toBe(0);
  });

  it.each([
    ["avatar", "profilePicture"], ["cover", "coverPicture"],
  ] as const)("counts a %s picture only once moderation approves it", async (slot, key) => {
    const records = deps("u-owner");
    const picture = (moderationState: string) => ({
      ...OWNER, [`${slot}ObjectKey`]: "owned", [`${slot}Generation`]: "g1", [`${slot}ModerationState`]: moderationState,
    }) as ProfileRecord;
    expect(line(await readPointsBreakdown(picture("approved"), records), key)).toMatchObject({ count: 1, points: 1 });
    for (const state of ["pending", "needs_review", "hidden"]) {
      expect(line(await readPointsBreakdown(picture(state), records), key)).toMatchObject({ count: 0, points: 0 });
    }
  });

  it("does not count a legacy avatar URL as a picture", async () => {
    const owner = { ...OWNER, avatarUrl: "https://example.com/avatar.jpg" };
    expect(line(await readPointsBreakdown(owner, deps("u-owner")), "profilePicture")?.points).toBe(0);
  });

  it("awards points for each memory, pub rating, hosted Plan and joined Plan", async () => {
    const records = deps("u-owner", {
      memories: async () => ["2026-11-01T20:00:00Z", "2026-11-02T20:00:00Z"],
      pubReviews: async () => 3,
      planActivity: async () => ({
        hosted: ["2026-11-01T18:00:00Z", "2026-11-08T18:00:00Z"],
        joined: ["2026-11-03T19:00:00Z", "2026-11-04T19:00:00Z", "2026-11-05T19:00:00Z", "2026-11-06T19:00:00Z"],
      }),
    });
    const breakdown = await readPointsBreakdown(OWNER, records);
    expect(line(breakdown, "memory")).toMatchObject({ count: 2, points: 2 });
    expect(line(breakdown, "pubReview")).toMatchObject({ count: 3, points: 3 });
    expect(line(breakdown, "planHosted")).toMatchObject({ count: 2, points: 2 });
    expect(line(breakdown, "planJoined")).toMatchObject({ count: 4, points: 4 });
    expect(line(breakdown, "priceLogged")?.points).toBe(10);
    expect(line(breakdown, "drinkReview")?.points).toBe(10);
  });

  it("caps memories, hosted Plans and joined Plans at 5 a London day each", async () => {
    // 23:30 UTC on 1 Nov is still 1 Nov in London (GMT). From 23:00 UTC on 1 Jul it is 2 Jul in London (BST).
    const sixOnFirstNovember = Array.from({ length: 6 }, (_, hour) => `2026-11-01T${String(18 + hour).padStart(2, "0")}:30:00Z`);
    const julyAcrossMidnight = ["2026-07-01T22:30:00Z", "2026-07-01T22:45:00Z", "2026-07-01T23:00:00Z", "2026-07-01T23:15:00Z", "2026-07-01T23:30:00Z", "2026-07-01T21:30:00Z"];
    const breakdown = await readPointsBreakdown(OWNER, deps("u-owner", {
      memories: async () => sixOnFirstNovember,
      planActivity: async () => ({ hosted: julyAcrossMidnight, joined: [...sixOnFirstNovember, "2026-11-02T12:00:00Z"] }),
    }));
    expect(line(breakdown, "memory")).toMatchObject({ count: 5, points: 5 });
    expect(line(breakdown, "planHosted")).toMatchObject({ count: 6, points: 6 });
    expect(line(breakdown, "planJoined")).toMatchObject({ count: 6, points: 6 });
  });

  it.each(["memories", "pubReviews", "planActivity"] as const)("marks points degraded when %s cannot be read", async (failedRead) => {
    const records = deps("u-owner");
    records[failedRead] = async () => { throw new Error("unavailable"); };
    const breakdown = await readPointsBreakdown(OWNER, records);
    expect(breakdown.status).toBe("degraded");
  });

  it("adds ledger awards once and preserves points from drops logged before the ledger", async () => {
    const breakdown = await readPointsBreakdown(OWNER, deps("u-owner", {
      drops: async () => [
        { id: "old", venueId: "lamb", createdAt: "2026-10-03", priced: true, checked: true },
        { id: "award", venueId: "anchor", createdAt: "2026-11-02", priced: true, checked: true },
        { id: "reversed", venueId: "stars", createdAt: "2026-11-02", priced: true, checked: true },
      ],
      priceAwards: async () => new Map([
        ["award", { logged: 15, checked: 2 }],
        ["reversed", { logged: 0, checked: 0 }],
      ]),
    }));
    expect(line(breakdown, "priceLogged")).toMatchObject({ count: 3, points: 20 });
    expect(line(breakdown, "priceChecked")).toMatchObject({ count: 3, points: 12 });
  });

  it("awards no visit or completion points for unproven Beens", async () => {
    const breakdown = await readPointsBreakdown(OWNER, deps("u-owner", {
      drops: async () => [],
      addedPubs: async () => 0,
      fixedPubs: async () => 0,
      drinkReviews: async () => 0,
      londonDistricts: async () => new Map([["WC1", ["lamb"]]]),
      challenges: async () => new Map([["red-lion", [{ label: "Lamb", venueIds: ["lamb"] }]]]),
    }));
    expect(breakdown.total).toBe(2);
    expect(line(breakdown, "been")).toMatchObject({ count: 0, points: 0 });
  });

  it("scores a pub with a Pint Drop once despite repeated Beens and aliases", async () => {
    const breakdown = await readPointsBreakdown(OWNER, deps("u-owner", {
      drops: async () => [
        { venueId: "anchor-old", createdAt: "2026-11-15T18:00:00Z", priced: false, checked: false },
        { venueId: "anchor", createdAt: "2026-11-15T19:00:00Z", priced: true, checked: false },
      ],
    }));
    expect(line(breakdown, "been")).toMatchObject({ count: 1, points: 5 });
    expect(line(breakdown, "priceLogged")).toMatchObject({ count: 1, points: 5 });
  });

  it("counts each record once at its own value", async () => {
    const breakdown = await readPointsBreakdown(OWNER, deps("u-owner"));
    expect(breakdown.status).toBe("ready");
    // lamb, mitre, anchor and stars: four distinct pubs.
    expect(line(breakdown, "been")).toMatchObject({ count: 4, points: 20 });
    // Two priced drops; the notes-only drop earns nothing.
    expect(line(breakdown, "priceLogged")).toMatchObject({ count: 2, points: 10 });
    expect(line(breakdown, "priceChecked")).toMatchObject({ count: 1, points: 10 });
    expect(line(breakdown, "district")).toMatchObject({ count: 1, points: 50 });
    expect(breakdown.districts).toEqual(["WC1"]);
    expect(line(breakdown, "pubAdded")).toMatchObject({ count: 1, points: 20 });
    expect(line(breakdown, "pubFixed")).toMatchObject({ count: 2, points: 10 });
    expect(line(breakdown, "drinkReview")).toMatchObject({ count: 2, points: 10 });
    expect(line(breakdown, "letterArea")).toMatchObject({ count: 1, points: 1000 });
    expect(breakdown.total).toBe(1132);
    expect(breakdown.level).toBe(6);
    expect(breakdown.nextLevelAt).toBe(1200);
  });

  it("gives a new account points for its account and handle", async () => {
    const breakdown = await readPointsBreakdown(
      OWNER,
      deps("u-owner", {
        drops: async () => [],
        addedPubs: async () => 0,
        fixedPubs: async () => 0,
        drinkReviews: async () => 0,
      }),
    );
    expect(breakdown).toMatchObject({ status: "ready", total: 2, level: 1, nextLevelAt: 50, districts: [] });
    expect(breakdown.lines.filter((entry) => entry.points > 0).map((entry) => entry.key)).toEqual(["account", "handle"]);
  });

  it("marks the total degraded and counts nothing from a store that failed", async () => {
    const breakdown = await readPointsBreakdown(
      OWNER,
      deps("u-owner", {
        addedPubs: async () => {
          throw new Error("store down");
        },
      }),
    );
    expect(breakdown.status).toBe("degraded");
    expect(line(breakdown, "pubAdded")).toMatchObject({ count: 0, points: 0 });
    expect(breakdown.total).toBe(1112);
  });

  it("pays for finished challenges and doubles one finished inside its month", async () => {
    const breakdown = await readPointsBreakdown(
      OWNER,
      deps("u-owner", {
        drops: async () => [
          { venueId: "mitre", createdAt: "2026-07-01T19:00:00Z", priced: false, checked: false },
          { venueId: "anchor-old", createdAt: "2026-11-02T20:00:00Z", priced: false, checked: false },
          { venueId: "lamb", createdAt: "2026-08-01T19:00:00Z", priced: true, checked: true },
          { venueId: "lamb", createdAt: "2026-10-06T19:00:00Z", priced: true, checked: false },
          { venueId: "stars", createdAt: "2026-10-07T19:00:00Z", priced: false, checked: false },
        ],
        challenges: async () =>
          new Map([
            ["red-lion", [{ label: "Mitre", venueIds: ["mitre"] }]],
            ["kings-head", [{ label: "Lamb", venueIds: ["lamb"] }]],
            ["ship", [{ label: "Lamb", venueIds: ["lamb"] }, { label: "Mitre", venueIds: ["mitre"] }]],
            ["every-district", [{ label: "SE1", venueIds: ["anchor"] }, { label: "N1", venueIds: ["nowhere"] }]],
          ]),
      }),
    );
    expect(breakdown.status).toBe("ready");
    expect(line(breakdown, "challenge")).toMatchObject({ count: 3, points: 1500 });
    expect(line(breakdown, "challengeDoubled")).toMatchObject({ count: 2, points: 1000 });
    expect(breakdown.total).toBe(1132 + 2500);
    expect(breakdown.challenges.map(({ id, done, total, finished, doubled }) => [id, done, total, finished, doubled])).toEqual([
      ["red-lion", 1, 1, true, true],
      ["kings-head", 1, 1, true, true],
      ["ship", 2, 2, true, false],
      ["every-district", 1, 2, false, false],
      ["trades", 0, 0, false, false],
      ["monopoly", 0, 0, false, false],
    ]);
    expect(breakdown.challenges[3]?.left).toEqual([{ label: "N1" }]);
  });

  it("never doubles a challenge with an unknown proof date", async () => {
    const breakdown = await readPointsBreakdown(
      OWNER,
      deps("u-owner", {
        drops: async () => [{ venueId: "mitre", createdAt: "", priced: false, checked: false }],
        challenges: async () => new Map([["red-lion", [{ label: "Mitre", venueIds: ["mitre"] }]]]),
      }),
    );
    expect(line(breakdown, "challenge")).toMatchObject({ count: 1, points: 500 });
    expect(line(breakdown, "challengeDoubled")).toMatchObject({ count: 0, points: 0 });
  });

  it.each(["drops", "venueAliases"] as const)(
    "withholds monthly completion dates when %s cannot be read",
    async (failedRead) => {
      const records: Partial<PointsDeps> = {
        drops: async () => [
          { venueId: "first", createdAt: "2026-06-01T19:00:00Z", priced: false, checked: false },
          { venueId: "last", createdAt: "2026-07-01T19:00:00Z", priced: false, checked: false },
        ],
        venueAliases: async () => (id) => id,
        challenges: async () => new Map([["red-lion", [
          { label: "First Red Lion", venueIds: ["first"] },
          { label: "Last Red Lion", venueIds: ["last"] },
        ]]]),
      };
      const healthy = await readPointsBreakdown(OWNER, deps("u-owner", records));
      expect(line(healthy, "challengeDoubled")).toMatchObject({ count: 1, points: 500 });
      const breakdown = await readPointsBreakdown(OWNER, deps("u-owner", {
        ...records,
        [failedRead]: async () => { throw new Error("record read unavailable"); },
      }));
      expect(breakdown.status).toBe("degraded");
      expect(line(breakdown, "challengeDoubled")).toMatchObject({ count: 0, points: 0 });
    },
  );

  it("finishes no challenge and marks the total degraded when challenges cannot be read", async () => {
    const breakdown = await readPointsBreakdown(
      OWNER,
      deps("u-owner", {
        challenges: async () => {
          throw new Error("pack missing");
        },
      }),
    );
    expect(breakdown.status).toBe("degraded");
    expect(line(breakdown, "challenge")).toMatchObject({ count: 0, points: 0 });
    expect(breakdown.challenges.every((challenge) => challenge.total === 0)).toBe(true);
  });

  it("finishes no district when the district list cannot be read", async () => {
    const breakdown = await readPointsBreakdown(
      OWNER,
      deps("u-owner", {
        londonDistricts: async () => {
          throw new Error("pack missing");
        },
      }),
    );
    expect(breakdown.status).toBe("degraded");
    expect(line(breakdown, "district")).toMatchObject({ count: 0, points: 0 });
  });

  it("marks points degraded when venue aliases cannot be read", async () => {
    const result = await readProfilePoints(
      request(),
      "owner",
      deps("u-owner", {
          drops: async () => [
          { venueId: "anchor", createdAt: "2026-10-05T19:00:00.000Z", priced: true, checked: false },
        ],
        venueAliases: async () => {
          throw new Error("alias file unavailable");
        },
      }),
    );
    expect(result).toMatchObject({ ok: true, body: { status: "degraded" } });
  });

  it("preserves a real alias-file failure through the default points reader", async () => {
    const indexRead = vi.spyOn(venueIndex, "readCityVenueIndex").mockResolvedValue(new Map());
    const fileRead = vi.spyOn(fs, "readFile").mockRejectedValue(new Error("alias file missing"));
    resetVenueAliasesForTests();
    try {
      const breakdown = await readPointsBreakdown({ handle: "" });
      expect(breakdown).toMatchObject({ status: "degraded", total: 0 });
    } finally {
      fileRead.mockRestore();
      indexRead.mockRestore();
      resetVenueAliasesForTests();
    }
  });
});

describe("readPointsStanding", () => {
  it("ranks only public price awards by London week and month without changing lifetime points", async () => {
    const drop = { venueId: "lamb", priced: true, checked: true, isPublic: true };
    const records = deps("u-owner", {
      drops: async () => [
        { ...drop, createdAt: "2026-06-28T22:59:00Z" },
        { ...drop, createdAt: "2026-06-28T23:00:00Z" },
        { ...drop, id: "award", createdAt: "2026-06-30T23:00:00Z" },
        { ...drop, id: "reversed", createdAt: "2026-07-01T10:00:00Z" },
        { ...drop, isPublic: false, createdAt: "2026-07-01T10:00:00Z" },
        { ...drop, createdAt: "2026-07-01T15:00:00Z" },
      ],
      priceAwards: async () => new Map([
        ["award", { logged: 15, checked: 2 }],
        ["reversed", { logged: 0, checked: 0 }],
      ]),
    });
    const lifetime = await readPointsStanding(OWNER, records, "mutual");
    const now = Date.parse("2026-07-01T11:00:00Z");
    expect(await readPointsStanding(OWNER, records, "mutual", now)).toEqual({
      ...lifetime, pricePoints: { week: 32, month: 17 },
    });
  });

  it("keeps private Plan points in the owner's standing only", async () => {
    const id = "points-privacy-test";
    memoryPlans.set(id, {
      plan: { id, status: "active", createdAt: "2026-11-01T18:00:00Z" },
      ownerUserId: "u-owner", crew: [],
    } as unknown as (typeof memoryPlans extends Map<string, infer T> ? T : never));
    try {
      const records = deps("u-owner", {
        planActivity: readPlanActivityDates, drops: async () => [],
        addedPubs: async () => 0, fixedPubs: async () => 0, drinkReviews: async () => 0,
      });
      expect((await readPointsStanding(OWNER, records, "self")).total).toBe(3);
      expect((await readPointsStanding(OWNER, records, "mutual")).total).toBe(2);
      expect((await readPointsStanding(OWNER, records, "other")).total).toBe(2);
    } finally {
      memoryPlans.delete(id);
    }
  });
  it("ranks all records with the existing points and level", async () => {
    const standing = await readPointsStanding(OWNER, deps("u-owner"));
    expect(standing).toEqual({ status: "ready", total: 1132, level: 6 });
  });

  it("requires a Pint Drop for a Been award", async () => {
    const records = deps("u-owner", {
      drops: async () => [], addedPubs: async () => 0, fixedPubs: async () => 0,
      drinkReviews: async () => 0, londonDistricts: async () => new Map(),
    });
    expect(await readPointsStanding(OWNER, records)).toEqual({ status: "ready", total: 2, level: 1 });
    records.drops = async () => [{ venueId: "lamb", createdAt: "2026-11-13T20:00:00Z", priced: false, checked: false }];
    expect(await readPointsStanding(OWNER, records)).toEqual({ status: "ready", total: 7, level: 1 });
  });

  it("preserves degraded status when a record read fails", async () => {
    const standing = await readPointsStanding(
      OWNER,
      deps("u-owner", {
        addedPubs: async () => {
          throw new Error("submissions unavailable");
        },
      }),
    );
    expect(standing).toEqual({ status: "degraded", total: 1112, level: 6 });
  });
});

describe("readProfilePoints", () => {
  it("gives the owner their breakdown", async () => {
    const result = await readProfilePoints(request(), "owner", deps("u-owner"));
    expect(result.ok && result.body.total).toBe(1132);
  });

  it.each([
    ["a signed-out reader", null],
    ["another account", "u-other"],
  ])("refuses %s", async (_label, caller) => {
    const asked: string[] = [];
    const result = await readProfilePoints(
      request(),
      "owner",
      deps(caller, {
        drops: async () => {
          asked.push("drops");
          return [];
        },
      }),
    );
    expect(result).toMatchObject({ ok: false, status: 403, code: "OWNER_ONLY" });
    expect(asked).toEqual([]);
  });

  it("answers an unknown or withdrawn handle as not found", async () => {
    expect(await readProfilePoints(request(), "nobody", deps("u-owner"))).toMatchObject({ ok: false, status: 404 });
    expect(
      await readProfilePoints(request(), "owner", deps("u-other", { withdrawn: async () => true })),
    ).toMatchObject({ ok: false, status: 404 });
  });
});
