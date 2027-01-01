import { describe, expect, it, vi } from "vitest";

import { MATES_BOARD_MAX_MATES, parseMateNames, parseMatesBoard, rankMatesBoard, type MatesBoardRow } from "@/lib/matesBoard";
import { readCrewMatesBoard, readMateNames, readMatesBoard, type MatesBoardDependencies } from "@/lib/matesBoard.server";
import type { PointsStanding } from "@/lib/points";
import type { ProfileRecord } from "@/lib/profileStore";

import { GET } from "@/app/api/social/mates-board/route";
import * as socialAccess from "@/lib/socialAccessServer";
import * as crews from "@/lib/socialCrewStore";

const VIEWER = { profileId: "p-me", handle: "me", accountId: "a-me" };

const STANDINGS: Record<string, PointsStanding> = {
  me: { status: "ready", total: 120, level: 2 },
  ada: { status: "ready", total: 400, level: 4 },
  bo: { status: "ready", total: 90, level: 2 },
  cy: { status: "ready", total: 50, level: 2 },
};

function profile(handle: string): ProfileRecord {
  return { id: `p-${handle}`, handle, userId: `u-${handle}` } as ProfileRecord;
}

const matesWhere = (keep: (handle: string) => boolean): MatesBoardDependencies["mates"] =>
  async (_viewer, handles) => new Map(handles.filter(keep).map((handle) => [handle, profile(handle)]));

function deps(overrides: Partial<MatesBoardDependencies> = {}): Partial<MatesBoardDependencies> {
  return {
    listMutuals: async () => ["Ada", "bo", "cy", "me", "bo"],
    mates: matesWhere(() => true),
    withdrawn: async () => new Set(),
    profile: async (handle) => profile(handle),
    standing: async (owner) => STANDINGS[owner.handle] ?? { status: "ready", total: 0, level: 1 },
    ...overrides,
  };
}

const handles = (rows: readonly MatesBoardRow[]) => rows.map((row) => row.handle);

describe("readMatesBoard", () => {
  it("uses the owner and friend scopes for memory points", async () => {
    const board = await readMatesBoard(VIEWER, deps({
      standing: async (_owner, scope) => ({ status: "ready", total: scope === "self" ? 3 : 2, level: 1 }),
    }));
    expect(board.rows.find((row) => row.handle === "me")?.total).toBe(3);
    expect(board.rows.find((row) => row.handle === "ada")?.total).toBe(2);
  });

  it("puts the reader and each friend on the board once, with their own points", async () => {
    const board = await readMatesBoard(VIEWER, deps());
    expect(board).toMatchObject({ status: "ready", capped: false });
    expect(handles(board.rows)).toEqual(["me", "ada", "bo", "cy"]);
    expect(board.rows[0]).toEqual({ handle: "me", self: true, total: 120, level: 2 });
    expect(board.rows.filter((row) => row.self)).toHaveLength(1);
  });

  it("leaves off a friend the live check refuses: a block, a mute or a lapsed follow", async () => {
    const asked: string[] = [];
    const board = await readMatesBoard(
      VIEWER,
      deps({
        mates: matesWhere((handle) => handle !== "bo"),
        standing: async (owner) => {
          asked.push(owner.handle);
          return STANDINGS[owner.handle]!;
        },
      }),
    );
    expect(handles(board.rows)).toEqual(["me", "ada", "cy"]);
    expect(asked).not.toContain("bo");
  });

  it("leaves off a friend moderation withdrew from public view", async () => {
    const board = await readMatesBoard(VIEWER, deps({ withdrawn: async () => new Set(["cy"]) }));
    expect(handles(board.rows)).toEqual(["me", "ada", "bo"]);
  });

  it("is unavailable, not short, when a friend check cannot answer", async () => {
    await expect(
      readMatesBoard(
        VIEWER,
        deps({
          mates: async () => {
            throw new Error("Friend relationship unavailable");
          },
        }),
      ),
    ).rejects.toThrow("Friend relationship unavailable");
    await expect(
      readMatesBoard(
        VIEWER,
        deps({
          withdrawn: async () => {
            throw new Error("withdrawal read failed");
          },
        }),
      ),
    ).rejects.toThrow("withdrawal read failed");
  });

  it("shows the reader alone when they have no friends", async () => {
    const board = await readMatesBoard(VIEWER, deps({ listMutuals: async () => [] }));
    expect(board.rows).toEqual([{ handle: "me", self: true, total: 120, level: 2 }]);
  });

  it("says when one person's records did not all load", async () => {
    const board = await readMatesBoard(
      VIEWER,
      deps({
        standing: async (owner) =>
          owner.handle === "ada" ? { ...STANDINGS.ada!, status: "degraded" } : STANDINGS[owner.handle]!,
      }),
    );
    expect(board.status).toBe("degraded");
  });

  it("ranks a bounded number of friends and says the board is capped", async () => {
    const many = Array.from({ length: MATES_BOARD_MAX_MATES + 5 }, (_, i) => `friend${String(i).padStart(3, "0")}`);
    const board = await readMatesBoard(VIEWER, deps({ listMutuals: async () => many }));
    expect(board.rows).toHaveLength(MATES_BOARD_MAX_MATES + 1);
    expect(board.capped).toBe(true);
  });
});

describe("readMateNames", () => {
  it("names mode never calls `profile` or `standing`, and still refuses a muted, blocked or withdrawn friend", async () => {
    const profileRead = vi.fn(async (handle: string) => profile(handle));
    const standing = vi.fn(async () => STANDINGS.me!);
    const checks = { mates: matesWhere((handle) => handle !== "bo"), withdrawn: async () => new Set(["cy"]) };
    const names = await readMateNames(VIEWER, deps({ ...checks, profile: profileRead, standing }));
    expect(names).toEqual({ rows: [{ handle: "me", self: true }, { handle: "ada", self: false }] });
    expect(profileRead).not.toHaveBeenCalled();
    expect(standing).not.toHaveBeenCalled();
    expect(handles((await readMatesBoard(VIEWER, deps(checks))).rows)).toEqual(names.rows.map((row) => row.handle));
  });

  it("is unavailable, not short, when a check cannot answer", async () => {
    const fail = async () => { throw new Error("read failed"); };
    for (const broken of [{ listMutuals: fail }, { mates: fail }, { withdrawn: fail }]) {
      await expect(readMateNames(VIEWER, deps(broken))).rejects.toThrow("read failed");
    }
  });
});

describe("readCrewMatesBoard", () => {
  const crewId = "50000000-0000-4000-8000-000000000071";

  it("ranks only mutual current crew members, before applying the cap and live privacy checks", async () => {
    const outsiders = Array.from({ length: MATES_BOARD_MAX_MATES }, (_, i) => `a-outsider-${i}`);
    const readStandings: string[] = [];
    const board = await readCrewMatesBoard(VIEWER, crewId, {
      ...deps({
        listMutuals: async () => [...outsiders, "bo", "cy", "ADA"],
        mates: matesWhere((handle) => handle !== "cy"),
        withdrawn: async () => new Set(["bo"]),
        standing: async (owner) => {
          readStandings.push(owner.handle);
          return STANDINGS[owner.handle]!;
        },
      }),
      readCrew: async () => ({
        kind: "member", title: "Fixture Tuesday Crew",
        members: ["me", "Ada", "bo", "cy", "non-mutual"].map((handle) => ({ handle })),
      }),
    });
    expect(board).toMatchObject({ capped: false, crewTitle: "Fixture Tuesday Crew" });
    expect(handles(board!.rows)).toEqual(["me", "ada"]);
    expect(readStandings).toEqual(["me", "ada"]);
  });

  it("refuses a preview before reading anybody's points or follow graph", async () => {
    const board = await readCrewMatesBoard(VIEWER, crewId, {
      ...deps({ listMutuals: async () => { throw new Error("unexpected follow read"); } }),
      readCrew: async () => ({ kind: "preview" }),
    });
    expect(board).toBeNull();
  });

  it("shows only the viewer if none of the current members is a friend", async () => {
    const board = await readCrewMatesBoard(VIEWER, crewId, {
      ...deps(), readCrew: async () => ({ kind: "member", title: "Fixture Crew", members: [{ handle: "me" }] }),
    });
    expect(handles(board!.rows)).toEqual(["me"]);
  });
});

describe("rankMatesBoard", () => {
  const rows: MatesBoardRow[] = [
    { handle: "me", self: true, total: 120, level: 2 },
    { handle: "ada", self: false, total: 400, level: 4 },
    { handle: "bo", self: false, total: 90, level: 2 },
    { handle: "cy", self: false, total: 50, level: 2 },
  ];

  it("ranks all time by total", () => {
    expect(rankMatesBoard(rows).map((row) => [row.handle, row.place, row.total])).toEqual([
      ["ada", 1, 400],
      ["me", 2, 120],
      ["bo", 3, 90],
      ["cy", 4, 50],
    ]);
  });

  it("shares places for equal total points and skips the next place", () => {
    const tied = [...rows, { handle: "di", self: false, total: 120, level: 2 }];
    expect(rankMatesBoard(tied).map((row) => [row.handle, row.place, row.total])).toEqual([
      ["ada", 1, 400],
      ["di", 2, 120],
      ["me", 2, 120],
      ["bo", 4, 90],
      ["cy", 5, 50],
    ]);
  });
});

describe("parseMatesBoard", () => {
  it("reads the route's answer and refuses a row with an invented count", () => {
    const answer = { status: "ready", capped: false, rows: [{ handle: "me", self: true, total: 5, level: 1 }] };
    expect(parseMatesBoard(answer)).toEqual(answer);
    expect(parseMatesBoard({ ...answer, rows: [{ ...answer.rows[0], total: -3 }] })).toBeNull();
    expect(parseMatesBoard({ ...answer, rows: [{ ...answer.rows[0], total: 1.5 }] })).toBeNull();
  });

  it("never reads a names answer as a board of zero scores, or an error body as no friends", () => {
    const names = { rows: [{ handle: "me", self: true }] };
    expect(parseMateNames(names)).toEqual(names);
    expect(parseMatesBoard({ status: "ready", capped: false, ...names })).toBeNull();
    expect(parseMateNames({ error: "We couldn't load the leaderboard. Try again." })).toBeNull();
    expect(parseMateNames({ rows: [{ handle: "me" }] })).toBeNull();
  });
});

describe("crew board access", () => {
  it("gives a preview reader, a former member and an invalid crew link the same private refusal", async () => {
    const gate = vi.spyOn(socialAccess, "requireVerifiedSocialActor").mockResolvedValue({
      ok: true, actor: VIEWER, authUserId: VIEWER.accountId,
    });
    const store = crews.createSocialCrewStore();
    const read = vi.spyOn(store, "read").mockResolvedValue({
      kind: "preview", title: "Fixture private title", phase: "live", startsAt: "2026-12-01T20:00:00Z",
      nightArea: null, joinRequestState: "none",
    });
    const factory = vi.spyOn(crews, "createSocialCrewStore").mockReturnValue(store);
    const id = "50000000-0000-4000-8000-000000000071";
    try {
      const ask = (query: string) => GET(new Request(`http://localhost/api/social/mates-board?${query}`));
      const preview = await ask(`crew=${id}`);
      read.mockRejectedValue(new crews.SocialCrewStoreError("NOT_FOUND", 404, "Crawl not found."));
      const former = await ask(`crew=${id}`);
      const invalid = await ask("crew=");
      const duplicate = await ask(`crew=${id}&crew=${id}`);
      for (const response of [preview, former, invalid, duplicate]) {
        expect(response.status).toBe(404);
        expect(response.headers.get("cache-control")).toBe("private, no-store");
        expect(await response.json()).toEqual({ code: "SOCIAL_CREW_NOT_FOUND", error: "Group not found.", retryable: false });
      }
    } finally {
      factory.mockRestore();
      gate.mockRestore();
    }
  });
});
