// The visibility matrix for the three passport reads
// (lib/profilePassport.server.ts): anonymous, a signed-in stranger, a mate and
// the owner, against a public and a private account. Every store is a fake, so
// what each reader receives is the whole of the proof.

import { describe, expect, it, vi } from "vitest";

import type { AccountVisibility } from "@/lib/accountVisibility";
import { verifyCallerAuth, type CallerAuthVerification } from "@/lib/authServer";
import type { CityId } from "@/lib/cities";
import { pintDropsStore } from "@/lib/pintDropsStore";
import { PASSPORT_COPY, TASTE_COPY } from "@/lib/profilePassport";
import {
  CappedRead,
  defaultPassportDeps,
  readPassportBeen,
  readPassportOverlap,
  readPassportRanked,
  readPassportTaste,
  type PassportDeps,
  type PassportRankedRow,
} from "@/lib/profilePassport.server";
import type { ProfileRecord } from "@/lib/profileStore";

vi.mock("@/lib/authServer", async (original) => {
  const actual = await original<typeof import("@/lib/authServer")>();
  return { ...actual, verifyCallerAuth: vi.fn(actual.verifyCallerAuth) };
});

const OWNER = { id: "p-owner", handle: "owner", userId: "u-owner" };
const MATE = { id: "p-mate", handle: "mate", userId: "u-mate" };
const STRANGER = { id: "p-stranger", handle: "stranger", userId: "u-stranger" };

type Reader = "anon" | "stranger" | "mate" | "owner";
const USER_FOR: Record<Reader, string | null> = {
  anon: null,
  stranger: STRANGER.userId,
  mate: MATE.userId,
  owner: OWNER.userId,
};

function row(base: typeof OWNER, visibility: AccountVisibility = "public"): ProfileRecord {
  return { ...base, visibility } as ProfileRecord;
}

function rankedRows(ids: string[]): PassportRankedRow[] {
  return ids.map((id, index) => ({ venueId: id, venueName: id.toUpperCase(), place: index + 1, updatedAt: "2026-10-01T10:00:00.000Z" }));
}

function deps(reader: Reader, visibility: AccountVisibility, overrides: Partial<PassportDeps> = {}): PassportDeps {
  const profiles = new Map([
    [OWNER.handle, row(OWNER, visibility)],
    [MATE.handle, row(MATE)],
    [STRANGER.handle, row(STRANGER)],
  ]);
  // owner <-> mate is mutual; stranger follows owner one way.
  const edges = new Set(["mate>owner", "owner>mate", "stranger>owner"]);
  return {
    verifyCaller: async () => USER_FOR[reader],
    profiles: {
      getByHandle: async (handle) => profiles.get(handle) ?? null,
      getByUserId: async (userId) => [...profiles.values()].find((entry) => entry.userId === userId) ?? null,
    },
    follows: { isFollowing: async (a, b) => edges.has(`${a}>${b}`) },
    liveMutual: async () => true,
    withdrawn: async () => false,
    dropViewer: async () => (USER_FOR[reader] ? { handle: reader, mutualHandles: new Set<string>() } : undefined),
    diary: async () => [{ venueId: "lamb", venueName: "The Lamb", date: "2026-10-01", source: "diary" }],
    drops: async () => [
      { venueId: "lamb", drink: "Guinness", createdAt: "2026-10-05T19:00:00.000Z" },
      { venueId: "stars", drink: "Guinness", createdAt: "2026-10-06T19:00:00.000Z" },
    ],
    plans: async () => [{ venueId: "mitre", venueName: "Ye Olde Mitre", date: "2026-09-01", source: "plan" }],
    wanted: async (profileId) =>
      profileId === OWNER.id
        ? [{ venueId: "cittie", venueName: "Cittie of Yorke" }, { venueId: "", venueName: "" }]
        : [{ venueId: "cittie", venueName: "Cittie of Yorke" }],
    // Cittie is on both lists, so it counts once.
    wantToVisit: async () => [{ venueId: "cittie", venueName: "Cittie of Yorke" }, { venueId: "george", venueName: "The George" }],
    beenHere: async () => [],
    rankings: async (profileId) =>
      profileId === OWNER.id ? rankedRows(["lamb", "stars", "mitre", "a", "b"]) : rankedRows(["stars", "z", "lamb"]),
    nightProfile: async () => ({ patch: "Soho" }),
    dropVenueIds: async () => ["lamb", "stars"],
    // The author's own complete list answers like the public one unless a case
    // sets it, so a case that names one author's venues covers both reads.
    ownDropVenueIds: async (author) => (overrides.dropVenueIds ?? (async () => ["lamb", "stars"]))(author, undefined),
    venue: async (venueId) => ({ name: venueId.toUpperCase(), borough: "Camden", point: [-0.12, 51.52] }),
    heritageDateLabel: async (venueId) => (venueId === "lamb" ? "Built 1729" : null),
    venueAliases: async () => (venueId) => venueId,
    ...overrides,
  };
}

const request = () => new Request("https://example.test/api/profiles/owner/been");
const UNAVAILABLE = { ok: false, status: 503, code: "STORE_UNAVAILABLE" };

describe("GET been", () => {
  it("gives the owner every source, the counts and their own cover", async () => {
    const result = await readPassportBeen(request(), "owner", deps("owner", "private"));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.body.access).toBe("full");
    expect(result.body.count).toBe(3);
    expect(result.body.venues.map((venue) => venue.venueId).sort()).toEqual(["lamb", "mitre", "stars"]);
    expect(result.body.venues.find((venue) => venue.venueId === "lamb")?.sources).toEqual(["diary", "pint_drop"]);
    expect(result.body.wantToTryCount).toBe(3);
    expect(result.body.cover).toEqual({ patch: "Soho" });
  });

  it.each<Reader>(["anon", "stranger", "mate"])(
    "gives %s only the drops of a public account, and no cover",
    async (reader) => {
      const result = await readPassportBeen(request(), "owner", deps(reader, "public"));
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.body.access).toBe("shared");
      expect(result.body.venues.map((venue) => venue.venueId)).toEqual(["stars", "lamb"]);
      expect(result.body.venues.every((venue) => venue.sources.join() === "pint_drop")).toBe(true);
      expect(result.body.cover).toBeNull();
    },
  );

  it.each<Reader>(["anon", "stranger"])("refuses %s on a private account", async (reader) => {
    const result = await readPassportBeen(request(), "owner", deps(reader, "private"));
    expect(result).toMatchObject({ ok: false, status: 403, code: "PRIVATE_ACCOUNT" });
  });

  it.each<Reader>(["anon", "stranger", "mate"])(
    "never shows %s the owner's Been here list, and never asks for it",
    async (reader) => {
      const asked: string[] = [];
      const result = await readPassportBeen(
        request(),
        "owner",
        deps(reader, "public", {
          beenHere: async () => (asked.push("beenHere"), [{ venueId: "grapes", venueName: "The Grapes" }]),
        }),
      );
      expect(asked).toEqual([]);
      expect(result.ok && result.body.venues.some((venue) => venue.venueId === "grapes")).toBe(false);
      expect(result.ok && result.body.venues.every((venue) => !venue.sources.includes("been_here"))).toBe(true);
    },
  );

  it("answers a withdrawn or unknown handle as not found", async () => {
    expect(await readPassportBeen(request(), "nobody", deps("owner", "public"))).toMatchObject({ status: 404 });
    expect(
      await readPassportBeen(request(), "owner", deps("anon", "public", { withdrawn: async () => true })),
    ).toMatchObject({ status: 404 });
  });

  it("answers unavailable, never not found, when the owner check on a withdrawn handle cannot verify the bearer", async () => {
    vi.mocked(verifyCallerAuth).mockResolvedValue({ status: "unavailable" });
    try {
      const { withdrawn } = defaultPassportDeps();
      for (const read of [readPassportBeen, readPassportOverlap, readPassportTaste, readPassportRanked]) {
        expect(await read(request(), "pubmaxx_smoke", deps("owner", "public", { withdrawn }))).toMatchObject(UNAVAILABLE);
      }
    } finally {
      vi.mocked(verifyCallerAuth).mockReset();
    }
  });

  it("answers unavailable, never a refusal, when production bearer verification is unavailable", async () => {
    vi.mocked(verifyCallerAuth).mockResolvedValue({ status: "unavailable" });
    try {
      const { verifyCaller } = defaultPassportDeps();
      for (const read of [readPassportBeen, readPassportOverlap, readPassportTaste, readPassportRanked]) {
        expect(await read(request(), "owner", deps("owner", "private", { verifyCaller }))).toMatchObject(UNAVAILABLE);
      }
    } finally {
      vi.mocked(verifyCallerAuth).mockReset();
    }
  });

  it.each<[CallerAuthVerification["status"], CallerAuthVerification, boolean]>([
    ["absent", { status: "absent" }, false],
    ["invalid", { status: "invalid" }, false],
    ["banned", { status: "banned" }, false],
    ["verified", { status: "verified", identity: { id: OWNER.userId, email: null, createdAt: null } }, true],
  ])("reads a production %s bearer as the matching reader of a private passport", async (_status, verification, owner) => {
    vi.mocked(verifyCallerAuth).mockResolvedValue(verification);
    try {
      const { verifyCaller } = defaultPassportDeps();
      const result = await readPassportBeen(request(), "owner", deps("owner", "private", { verifyCaller }));
      if (owner) expect(result.ok).toBe(true);
      else expect(result).toMatchObject({ ok: false, status: 403, code: "PRIVATE_ACCOUNT" });
    } finally {
      vi.mocked(verifyCallerAuth).mockReset();
    }
  });
});

describe("GET overlap", () => {
  it("refuses overlap when the live friend check is blocked", async () => {
    const result = await readPassportOverlap(request(), "owner", deps("mate", "public", {
      liveMutual: async () => false,
    }));
    expect(result).toEqual({
      ok: false,
      status: 403,
      code: "MATES_ONLY",
      error: "Only friends see this.",
    });
  });

  it("gives a friend the two name lists and nothing else", async () => {
    const result = await readPassportOverlap(request(), "owner", deps("mate", "private"));
    expect(result).toEqual({
      ok: true,
      body: {
        topFive: [
          { venueId: "lamb", venueName: "LAMB" },
          { venueId: "stars", venueName: "STARS" },
        ],
        wantToTry: [{ venueId: "cittie", venueName: "Cittie of Yorke" }],
        been: {
          both: [
            { venueId: "lamb", venueName: "LAMB", point: [-0.12, 51.52] },
            { venueId: "stars", venueName: "STARS", point: [-0.12, 51.52] },
          ],
          onlyYou: [{ venueId: "mitre", venueName: "Ye Olde Mitre", point: [-0.12, 51.52] }],
          onlyThem: [],
        },
      },
    });
  });

  it("compares the viewer's whole Been list with only the friend's shared one", async () => {
    const askedFor: string[] = [];
    const result = await readPassportOverlap(
      request(),
      "owner",
      deps("mate", "private", {
        diary: async (userId) => (askedFor.push(`diary:${userId}`), []),
        plans: async (userId) => (askedFor.push(`plans:${userId}`), []),
        beenHere: async (handle) => (askedFor.push(`beenHere:${handle}`), [{ venueId: "grapes", venueName: "The Grapes" }]),
        drops: async (author) =>
          author === "owner"
            ? [{ venueId: "anchor", drink: "Guinness", createdAt: "2026-10-05T19:00:00.000Z" }]
            : [],
        dropVenueIds: async (author) => (author === "owner" ? ["anchor"] : []),
      }),
    );
    expect(askedFor.sort()).toEqual(["beenHere:mate", "diary:u-mate", "plans:u-mate"]);
    expect(result.ok && result.body.been).toEqual({
      both: [],
      onlyYou: [{ venueId: "grapes", venueName: "The Grapes", point: [-0.12, 51.52] }],
      onlyThem: [{ venueId: "anchor", venueName: "ANCHOR", point: [-0.12, 51.52] }],
    });
  });

  it.each(["owner", "mate"])("answers unavailable when %s's Cambridge drop read fails", async (failedAuthor) => {
    const readCities = async (author: string, cities: readonly CityId[]) => {
      if (author === failedAuthor && cities.includes("cambridge")) throw new Error("city read unavailable");
      return ["lamb"];
    };
    // The signed-in mate reads their own history. The profile owner's history must be attributed.
    const read = failedAuthor === MATE.handle
      ? vi.spyOn(pintDropsStore(), "listOwnVenueIdsInCities").mockImplementation(readCities)
      : vi.spyOn(pintDropsStore(), "listVisibleAuthorVenueIdsInCities").mockImplementation(
          (author, _viewer, cities) => readCities(author, cities),
        );
    try {
      const { dropVenueIds, ownDropVenueIds } = defaultPassportDeps();
      const result = await readPassportOverlap(request(), "owner", deps("mate", "public", { dropVenueIds, ownDropVenueIds }));
      expect(result).toMatchObject(UNAVAILABLE);
    } finally {
      read.mockRestore();
    }
  });

  it("counts a friend's pub that fell off their capped drop timeline", async () => {
    // The timeline read stops at its cap, so the mate's old drop at the Anchor is
    // missing from it. The complete venue read still has it, so the Anchor is a
    // pub you have both been to, never "only you".
    const result = await readPassportOverlap(
      request(),
      "owner",
      deps("mate", "public", {
        plans: async () => [{ venueId: "anchor", venueName: "Anchor", date: "2026-09-01", source: "plan" }],
        drops: async () => [{ venueId: "stars", drink: "Guinness", createdAt: "2026-10-06T19:00:00.000Z" }],
        dropVenueIds: async (author) => (author === "owner" ? ["stars", "anchor"] : ["stars"]),
      }),
    );
    expect(result.ok && result.body.been?.both.map((venue) => venue.venueId)).toEqual(["anchor", "stars"]);
    expect(result.ok && result.body.been?.onlyYou.map((venue) => venue.venueId)).toEqual(["lamb"]);
  });

  it.each([
    ["diary", { diary: async () => { throw new CappedRead([{ venueId: "lamb", venueName: "The Lamb", date: "2026-10-01", source: "diary" }]); } }],
    ["plans", { plans: async () => { throw new CappedRead([{ venueId: "mitre", venueName: "Ye Olde Mitre", date: "2026-09-01", source: "plan" }]); } }],
    ["Been here", { beenHere: async () => { throw new CappedRead([{ venueId: "grapes", venueName: "The Grapes" }]); } }],
  ] as const)("keeps a capped %s read in the Been list but compares nothing", async (_source, override) => {
    const been = await readPassportBeen(request(), "owner", deps("owner", "public", override as Partial<PassportDeps>));
    expect(been.ok && been.body.status).toBe("ready");
    expect(been.ok && been.body.count).toBeGreaterThan(0);

    const overlap = await readPassportOverlap(request(), "owner", deps("mate", "public", override as Partial<PassportDeps>));
    expect(overlap.ok).toBe(true);
    expect(overlap.ok && overlap.body.been).toBeNull();
  });

  it.each<Reader>(["anon", "stranger", "owner"])("refuses %s, even on a public account", async (reader) => {
    expect(await readPassportOverlap(request(), "owner", deps(reader, "public"))).toMatchObject({
      ok: false,
      status: 403,
      code: "MATES_ONLY",
    });
  });
});

describe("GET taste", () => {
  it.each<Reader>(["anon", "stranger", "mate"])("refuses %s", async (reader) => {
    expect(await readPassportTaste(request(), "owner", deps(reader, "public"))).toMatchObject({
      status: 403,
      code: "OWNER_ONLY",
    });
  });
});

describe("the ranked list behind the share", () => {
  it.each<Reader>(["anon", "stranger", "mate"])("is the owner's alone, not %s's", async (reader) => {
    expect(await readPassportRanked(request(), "owner", deps(reader, "public"))).toMatchObject({ status: 403 });
  });
});

// Review finding 1 (PR 2402): the Night Profile holds a per-person ROUTE
// budget, not a fair price for one pint, and the passport printed it as "Fair
// pint". The captain's decision removes the field: the passport has no
// fair-pint line at all, on the cover or on the taste card.
describe("the passport has no fair-pint line", () => {
  it("prints no pint figure from a route budget, on the cover or the taste card", async () => {
    const { defaultPassportDeps } = await import("@/lib/profilePassport.server");
    const { memoryNightProfileStore, __resetNightProfileStore } = await import("@/lib/nightProfileStore");
    const { DEFAULT_NIGHT_PROFILE_INPUT } = await import("@/lib/nightProfile");
    __resetNightProfileStore();
    // A £40 route budget for the night.
    const nightBudgetPence = 4000;
    await memoryNightProfileStore.put(
      OWNER.userId,
      { ...DEFAULT_NIGHT_PROFILE_INPUT, context: { ...DEFAULT_NIGHT_PROFILE_INPUT.context, budgetLimitPence: nightBudgetPence } },
      null,
    );
    const production = defaultPassportDeps().nightProfile;
    const stored = await production(OWNER.userId);
    expect(Object.keys(stored ?? {})).toEqual(["patch"]);

    const been = await readPassportBeen(request(), "owner", deps("owner", "public", { nightProfile: production }));
    expect(been.ok).toBe(true);
    if (!been.ok) return;
    expect(Object.keys(been.body.cover ?? {})).toEqual(["patch"]);
    expect(JSON.stringify(been.body)).not.toMatch(/fair|£40|4000/i);
    const taste = await readPassportTaste(request(), "owner", deps("owner", "public", { nightProfile: production }));
    expect(taste.ok).toBe(true);
    if (!taste.ok) return;
    expect(taste.body.facts.map((fact) => fact.key as string)).not.toContain("fair_pint");
    expect(JSON.stringify(taste.body)).not.toMatch(/fair|£40/i);
    expect(PASSPORT_COPY).not.toHaveProperty("fairPint");
    expect(TASTE_COPY).not.toHaveProperty("fairPint");
    __resetNightProfileStore();
  });
});

// Review finding 2 (PR 2402): a former venue id and its successor are one pub.
// "lamb-old" was merged into "lamb"; the alias map says so.
describe("a former venue id and its successor are one pub", () => {
  const ALIASES: Record<string, string> = { "lamb-old": "lamb" };
  const canonical = async () => (id: string) => ALIASES[id] ?? id;

  it("finds the overlap when one friend ranked the old id and the other the new one", async () => {
    const result = await readPassportOverlap(
      request(),
      "owner",
      deps("mate", "public", {
        venueAliases: canonical,
        rankings: async (profileId) =>
          profileId === OWNER.id ? rankedRows(["lamb", "stars"]) : rankedRows(["lamb-old", "z"]),
        wanted: async (profileId) =>
          profileId === OWNER.id
            ? [{ venueId: "lamb", venueName: "The Lamb" }]
            : [{ venueId: "lamb-old", venueName: "The Lamb" }],
      }),
    );
    expect(result).toEqual({
      ok: true,
      body: {
        topFive: [{ venueId: "lamb", venueName: "LAMB" }],
        wantToTry: [{ venueId: "lamb", venueName: "The Lamb" }],
        been: expect.any(Object),
      },
    });
  });
});
