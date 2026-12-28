import "server-only";

// WHO IS ON THE MATES' BOARD. The reader and their mates, each with their own
// points from lib/points.server.ts.
//
// A mate here is a live mutual follow with no block or mute either way, asked
// through the one check for a list (unmutedMatesAmong in
// lib/socialMutual.server.ts), so the checks do not add reads for each mate. A
// private account lets its mates read the rest of its profile, and the board
// reaches mates alone, so a private mate stays on it. A handle moderation
// withdrew from public view never shows. A relationship or withdrawal read that
// fails makes the whole board unavailable rather than quietly short.

import { withdrawnHandles } from "@/lib/accountPublicAccess.server";
import { followStore } from "@/lib/followStore";
import {
  MATES_BOARD_MAX_MATES,
  type MateNamesAnswer,
  type MatesBoardAnswer,
  type MatesBoardRow,
} from "@/lib/matesBoard";
import { normalizeViewerHandle } from "@/lib/pintDrops";
import type { BoardPricePoints, PointsStanding } from "@/lib/points";
import { readPointsStanding } from "@/lib/points.server";
import { profileStore, type ProfileRecord } from "@/lib/profileStore";
import { createSocialCrewStore } from "@/lib/socialCrewStore";
import { unmutedMatesAmong, type MateViewer } from "@/lib/socialMutual.server";

/** How many people's points are read at once. */
const STANDING_READS_AT_ONCE = 6;

export type MatesBoardDependencies = {
  listMutuals(handle: string): Promise<string[]>;
  /** The handles that are live mutuals with no block and no mute either way, with their profiles. Throws when it cannot tell. */
  mates(viewer: MateViewer, handles: readonly string[]): Promise<ReadonlyMap<string, ProfileRecord>>;
  /** The handles moderation withdrew from public view. Throws when it cannot tell. */
  withdrawn(handles: readonly string[]): Promise<ReadonlySet<string>>;
  profile(handle: string): Promise<ProfileRecord | null>;
  standing(owner: ProfileRecord, scope: "self" | "mutual"): Promise<PointsStanding & { pricePoints?: BoardPricePoints }>;
};

const defaultDependencies = (now = Date.now()): MatesBoardDependencies => ({
  listMutuals: (handle) => followStore().listMutuals(handle),
  mates: unmutedMatesAmong,
  withdrawn: withdrawnHandles,
  profile: (handle) => profileStore().getByHandle(handle),
  standing: (owner, scope) => readPointsStanding(owner, undefined, scope, now),
});

/** `read` over every item, a few at a time, in order. */
export async function inTurns<T, R>(items: readonly T[], read: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await read(items[index]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(STANDING_READS_AT_ONCE, items.length) }, worker));
  return results;
}

export async function readMatesBoard(
  viewer: MateViewer,
  dependencies: Partial<MatesBoardDependencies> = {},
): Promise<MatesBoardAnswer> {
  return readBoard(viewer, { ...defaultDependencies(), ...dependencies });
}

/** The people on the reader's board: the reader, then their mates A to Z. Reads nobody's points. */
export async function readMateNames(
  viewer: MateViewer,
  dependencies: Partial<MatesBoardDependencies> = {},
): Promise<MateNamesAnswer> {
  const { self, mates } = await readVisibleMates(viewer, { ...defaultDependencies(), ...dependencies });
  return { rows: [{ handle: self, self: true }, ...mates.map(({ handle }) => ({ handle, self: false }))] };
}

type CrewRoster = { kind: "preview" } | { kind: "member"; title: string; members: readonly { handle: string }[] };

export async function readCrewMatesBoard(
  viewer: MateViewer,
  crewId: string,
  dependencies: Partial<MatesBoardDependencies> & {
    readCrew?: (id: string, viewer: MateViewer) => Promise<CrewRoster>;
  } = {},
): Promise<MatesBoardAnswer | null> {
  const crew = await (dependencies.readCrew ?? createSocialCrewStore().read)(crewId, viewer);
  if (crew.kind !== "member") return null;
  const roster = new Set(crew.members.map((member) => normalizeViewerHandle(member.handle)));
  const board = await readBoard(viewer, { ...defaultDependencies(), ...dependencies }, roster);
  return { ...board, crewTitle: crew.title };
}

/** The reader and the mates they may see, after every mate, block, mute and withdrawal check. */
async function readVisibleMates(
  viewer: MateViewer,
  deps: Pick<MatesBoardDependencies, "listMutuals" | "mates" | "withdrawn">,
  roster?: ReadonlySet<string>,
): Promise<{ self: string; mates: { handle: string; profile: ProfileRecord }[]; capped: boolean }> {
  const self = normalizeViewerHandle(viewer.handle);

  const candidates = [...new Set((await deps.listMutuals(viewer.handle)).map(normalizeViewerHandle))]
    .filter((handle) => handle && handle !== self && (!roster || roster.has(handle)))
    .sort();
  const checked = candidates.slice(0, MATES_BOARD_MAX_MATES);
  const allowed = checked.length ? await deps.mates(viewer, checked) : new Map<string, ProfileRecord>();
  const mutual = checked.filter((handle) => allowed.has(handle));
  const hidden = mutual.length ? await deps.withdrawn(mutual) : new Set<string>();
  const mates = mutual.filter((handle) => !hidden.has(handle)).map((handle) => ({ handle, profile: allowed.get(handle)! }));
  return { self, mates, capped: candidates.length > checked.length };
}

async function readBoard(
  viewer: MateViewer,
  deps: MatesBoardDependencies,
  roster?: ReadonlySet<string>,
): Promise<MatesBoardAnswer> {
  const { self, mates, capped } = await readVisibleMates(viewer, deps, roster);

  const own = await deps.profile(self);
  const people = [...(own ? [own] : []), ...mates.map(({ profile }) => profile)];
  const standings = await inTurns(people, (profile) => deps.standing(profile, profile.id === viewer.profileId ? "self" : "mutual"));

  const rows: MatesBoardRow[] = people.map((profile, index) => {
    const standing = standings[index]!;
    const handle = normalizeViewerHandle(profile.handle);
    return {
      handle,
      self: handle === self,
      total: standing.total,
      level: standing.level,
      ...(standing.pricePoints ? { pricePoints: standing.pricePoints } : {}),
    };
  });
  return {
    status: standings.some((standing) => standing.status === "degraded") ? "degraded" : "ready",
    capped,
    rows,
  };
}
