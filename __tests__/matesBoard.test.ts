import { describe, expect, it, vi } from "vitest";

import { MATES_BOARD_MAX_MATES, rankMatesBoard, type MatesBoardRow } from "@/lib/matesBoard";
import { readCrewMatesBoard, readMatesBoard, type MatesBoardDependencies } from "@/lib/matesBoard.server";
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

function deps(overrides: Partial<MatesBoardDependencies> = {}): Partial<MatesBoardDependencies> {
  return {
    listMutuals: async () => ["Ada", "bo", "cy", "me", "bo"],
    isMate: async () => true,
    withdrawn: async () => new Set(),
    profile: async (handle) => profile(handle),
    standing: async (owner) => STANDINGS[owner.handle] ?? { status: "ready", total: 0, level: 1 },
    ...overrides,
  };
}

const handles = (rows: readonly MatesBoardRow[]) => rows.map((row) => row.handle);

describe("readMatesBoard", () => {
  it("puts the reader and each mate on the board once, with their own points", async () => {
    const board = await readMatesBoard(VIEWER, deps());
    expect(board).toMatchObject({ status: "ready", capped: false });
    expect(handles(board.rows)).toEqual(["me", "ada", "bo", "cy"]);
    expect(board.rows[0]).toEqual({ handle: "me", self: true, total: 120, level: 2 });
    expect(board.rows.filter((row) => row.self)).toHaveLength(1);
  });

  it("leaves off a mate the live check refuses: a block, a mute or a lapsed follow", async () => {
    const asked: string[] = [];
    const board = await readMatesBoard(
      VIEWER,
      deps({
        isMate: async (_viewer, handle) => handle !== "bo",
        standing: async (owner) => {
          asked.push(owner.handle);
          return STANDINGS[owner.handle]!;
        },
      }),
    );
    expect(handles(board.rows)).toEqual(["me", "ada", "cy"]);
    expect(asked).not.toContain("bo");
  });

  it("leaves off a mate moderation withdrew from public view", async () => {
    const board = await readMatesBoard(VIEWER, deps({ withdrawn: async () => new Set(["cy"]) }));
    expect(handles(board.rows)).toEqual(["me", "ada", "bo"]);
  });

  it("is unavailable, not short, when a mate check cannot answer", async () => {
    await expect(
      readMatesBoard(
        VIEWER,
        deps({
          isMate: async () => {
            throw new Error("Mate relationship unavailable");
          },
        }),
      ),
    ).rejects.toThrow("Mate relationship unavailable");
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
});

describe("readCrewMatesBoard", () => {
  const crewId = "50000000-0000-4000-8000-000000000071";

  it("ranks only mutual current crew members, before applying the cap and live privacy checks", async () => {
    const outsiders = Array.from({ length: MATES_BOARD_MAX_MATES }, (_, i) => `a-outsider-${i}`);
    const readStandings: string[] = [];
    const board = await readCrewMatesBoard(VIEWER, crewId, {
      ...deps({
        listMutuals: async () => [...outsiders, "bo", "cy", "ADA"],
        isMate: async (_, handle) => handle !== "cy",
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
      read.mockRejectedValue(new crews.SocialCrewStoreError("NOT_FOUND", 404, "Social Crew not found."));
      const former = await ask(`crew=${id}`);
      const invalid = await ask("crew=");
      const duplicate = await ask(`crew=${id}&crew=${id}`);
      for (const response of [preview, former, invalid, duplicate]) {
        expect(response.status).toBe(404);
        expect(response.headers.get("cache-control")).toBe("private, no-store");
        expect(await response.json()).toEqual({ code: "SOCIAL_CREW_NOT_FOUND", error: "Social Crew not found.", retryable: false });
      }
    } finally {
      factory.mockRestore();
      gate.mockRestore();
    }
  });
});
