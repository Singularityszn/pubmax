import "server-only";

// Mates' activity is read live for the reader alone. Challenge finishes use
// only this reader's visible drops, never the owner's private points read.
//
// Who counts is the follow graph's mutuals, less anyone the reader muted, and
// each mate passes the one live-mate check (lib/socialMutual.server.ts) before
// their name is shown, so a block either way removes them at once. Profiles,
// mutes and the live-mate check are read for a list, never one mate at a time. What counts
// is a visible, organic drop in the public or friends lane, read through the
// drop store's own viewer rules: an anonymous drop never names its drinker, and
// a withdrawn or retired author never shows.

import { unresolvedVenueLabel } from "@/lib/cityVenueIds";
import { cleanDrinkMeasure } from "@/lib/drinkMeasure";
import { accountIsPrivate } from "@/lib/accountVisibility";
import { challengeProgress } from "@/lib/challenges";
import { followStore } from "@/lib/followStore";
import { groupsOf } from "@/lib/groupsOf";
import { identityHandleStore } from "@/lib/identityHandleStore";
import { MATES_ACTIVITY_LIMIT, type MatesActivityPint, type MatesActivityChallenge, type MatesActivityItem } from "@/lib/matesActivity";
import { normalizeViewerHandle, visibilityOf, type ViewerContext } from "@/lib/pintDrops";
import { pintDropsStore, type DropStamp, type PintDropDTO, type VisibleDropHistory } from "@/lib/pintDropsStore";
import { isProfileTombstoned, profileStore, type ProfileRecord } from "@/lib/profileStore";
import { firstLoggedDates, readChallengeSet } from "@/lib/points.server";
import { liveMutualsAmong, mutedAmong, type MutualViewer } from "@/lib/socialMutual.server";
import { storedVenueName } from "@/lib/storedVenueRef";
import { loadVenueAliasResolver } from "@/lib/venueAliases";
import { resolveStoredVenueForDisplay } from "@/lib/storedVenue.server";
import { venueMapUrl } from "@/lib/venueIndex";
import { verifiedPublicContributionIds } from "@/lib/verifiedContributor.server";

/** Stored handles in one stamp read: the list travels in the request line. */
const STAMP_HANDLES = 100;
/** Stamps one read returns for its handles. */
const STAMP_PAGE = 3 * MATES_ACTIVITY_LIMIT;
/** The fewest stamps one round follows, so a run of stamps that add no row does not cost a round each. */
const ROUND_MIN = 5;

/** A live mate whose whole reader-visible history was read, with the drops that may name them. */
type MateHistory = { mate: ProfileRecord; drops: readonly PintDropDTO[] };

export type MatesActivityDependencies = {
  listMutuals(handle: string): Promise<string[]>;
  /** The profile of each handle that has one. */
  profiles(handles: readonly string[]): Promise<ReadonlyMap<string, ProfileRecord>>;
  /** Which of these profiles the reader muted. */
  muted(profileId: string, mateIds: readonly string[]): Promise<ReadonlySet<string>>;
  /** Every handle each profile has worn, so a drop logged before a rename still finds its mate. */
  wornHandles(profileIds: readonly string[]): Promise<ReadonlyMap<string, readonly string[]>>;
  /** One page of the newest drops stored under these handles, newest first, before any reader rule. */
  newestStamps(storedHandles: readonly string[], offset: number, limit: number): Promise<DropStamp[]>;
  /** One mate's reader-visible drops, newest first, with completeness from before visibility filtering. */
  listMateDrops(mateHandle: string, viewer: ViewerContext): Promise<VisibleDropHistory>;
  listChallenges(histories: readonly MateHistory[]): Promise<MatesActivityChallenge[]>;
  /** The handles still mutual with no block either way, with their profiles as read now. */
  stillMutual(viewer: MutualViewer, handles: readonly string[]): Promise<ReadonlyMap<string, ProfileRecord>>;
  /** The pub's canonical id and the name the map prints for it. */
  venue(venueId: string): Promise<{ venueId: string; name: string }>;
};

const shownPublicly = (mate: ProfileRecord) => !isProfileTombstoned(mate) && !accountIsPrivate(mate.visibility);

const defaultDependencies = (): MatesActivityDependencies => ({
  listMutuals: (handle) => followStore().listMutuals(handle),
  profiles: (handles) => profileStore().getByHandles(handles),
  muted: mutedAmong,
  wornHandles: (profileIds) => identityHandleStore().handlesWornByProfiles(profileIds),
  newestStamps: (storedHandles, offset, limit) => pintDropsStore().listNewestStamps(storedHandles, null, offset, limit),
  listMateDrops: (mateHandle, viewer) => pintDropsStore().listVisibleHistory(undefined, viewer, mateHandle, null),
  listChallenges: async (histories) => {
    const open = histories.filter(({ mate }) => mate.userId && shownPublicly(mate));
    if (open.length === 0) return [];
    const history = await Promise.all([readChallengeSet(), loadVenueAliasResolver()]).catch(() => null);
    if (!history || history[1].status !== "ready") return [];
    const [set, aliases] = history;
    const finishes = open.flatMap(({ mate, drops }) => {
      const logged = firstLoggedDates(drops.map((drop) => ({
        venueId: drop.venueId,
        date: Date.parse(drop.createdAt) > 0 ? new Date(drop.createdAt).toISOString() : null,
      })), aliases.canonical);
      const challenges = challengeProgress(set, new Set(drops.map((drop) => aliases.canonical(drop.venueId))), logged);
      return challenges.flatMap((challenge) => challenge.finished && challenge.finishedAt ? [{
        mate,
        finish: {
          kind: "challenge_finished" as const,
          id: `challenge:${mate.id}:${challenge.id}`,
          handle: normalizeViewerHandle(mate.handle),
          challengeId: challenge.id,
          loggedAt: challenge.finishedAt,
        },
      }] : []);
    });
    if (finishes.length === 0) return [];
    const current = await profileStore().getByHandles(finishes.map(({ mate }) => mate.handle));
    return finishes.flatMap(({ mate, finish }) => {
      const now = current.get(mate.handle);
      return now && now.id === mate.id && shownPublicly(now) ? [finish] : [];
    });
  },
  stillMutual: liveMutualsAmong,
  venue: async (venueId) => {
    const [aliases, venue] = await Promise.all([loadVenueAliasResolver(), resolveStoredVenueForDisplay(venueId)]);
    return { venueId: aliases.canonical(venueId), name: venue ? storedVenueName(venue) : unresolvedVenueLabel(venueId) };
  },
});

/** A drop a mate may be named beside on their mates' lane. */
function shareableDrop(drop: PintDropDTO): boolean {
  const visibility = visibilityOf(drop);
  return (
    drop.status === "visible" &&
    (visibility === "public" || visibility === "friends") &&
    drop.provenance !== "demo"
  );
}

function cleanPrice(value: number | null): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
}

type Row = { loggedAt: string; id: string };

const newestFirst = (a: Row, b: Row) => b.loggedAt.localeCompare(a.loggedAt) || b.id.localeCompare(a.id);

/** The second a stamp falls in. Two stamps in different seconds sort the same way in every format. */
const second = (stamp: string) => stamp.slice(0, 19);

/** The mates' newest drop stamps, newest first, read a page at a time across every batch of handles. */
function stampSource(deps: Pick<MatesActivityDependencies, "newestStamps">, storedHandles: readonly string[]) {
  const groups = groupsOf(storedHandles, STAMP_HANDLES).map((handles) => ({ handles, offset: 0, oldest: "", open: true }));
  let held: DropStamp[] = [];
  let unread = "~";
  return {
    done: () => groups.every((group) => !group.open),
    /** The newest second a stamp not yet handed out may fall in. */
    unreadFrom: () => unread,
    /** The next stamps whose order no unread page can change. */
    async more(): Promise<DropStamp[]> {
      await Promise.all(groups.filter((group) => group.open).map(async (group) => {
        const page = await deps.newestStamps(group.handles, group.offset, STAMP_PAGE);
        held.push(...page);
        group.offset += page.length;
        group.open = page.length === STAMP_PAGE;
        if (page.length > 0) group.oldest = second(page.at(-1)!.createdAt);
      }));
      held.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      const open = groups.filter((group) => group.open);
      unread = open.map((group) => group.oldest).sort((a, b) => b.localeCompare(a))[0] ?? "";
      const unsettled = open.length === 0 ? -1 : held.findIndex((stamp) => second(stamp.createdAt).localeCompare(unread) <= 0);
      const settled = held.slice(0, unsettled === -1 ? held.length : unsettled);
      held = held.slice(settled.length);
      return settled;
    },
  };
}

/**
 * Up to MATES_ACTIVITY_LIMIT pints and challenge finishes, newest first.
 * See README.md's Social section for the reader-visible activity contract.
 *
 * The page holds MATES_ACTIVITY_LIMIT rows, so a mate's history is read only
 * when their newest drop can still reach it. The stamps say whose that is:
 * they are followed newest first until the page is full and every unread
 * stamp is from an older second than its last row. The answer is the one a
 * read of every mate gives.
 */
export async function readMatesActivity(
  viewer: MutualViewer,
  dependencies: Partial<MatesActivityDependencies> = {},
): Promise<MatesActivityItem[]> {
  const deps = { ...defaultDependencies(), ...dependencies };
  const self = normalizeViewerHandle(viewer.handle);
  const mutuals = await deps.listMutuals(viewer.handle);
  const candidates = [...new Set(mutuals.map(normalizeViewerHandle).filter((handle) => handle && handle !== self))];
  if (candidates.length === 0) return [];
  const profiles = await deps.profiles(candidates);
  const known = candidates.flatMap((handle) => profiles.has(handle) ? [{ handle, profile: profiles.get(handle)! }] : []);
  const muted = await deps.muted(viewer.profileId, known.map(({ profile }) => profile.id));
  const unmuted = known.filter(({ profile }) => !muted.has(profile.id));
  const mates = new Set(unmuted.map(({ handle }) => handle));
  if (mates.size === 0) return [];

  const readerContext: ViewerContext = { handle: self, mutualHandles: mates };
  // A mate with no live account never passes the mate check, so their drops are not looked for.
  const nameable = unmuted.filter(({ profile }) => profile.userId && !isProfileTombstoned(profile));
  const worn = await deps.wornHandles(nameable.map(({ profile }) => profile.id));
  const mateOf = new Map<string, string>();
  for (const { handle, profile } of nameable) {
    for (const stored of [handle, ...(worn.get(profile.id) ?? [])]) mateOf.set(normalizeViewerHandle(stored), handle);
  }

  const stamps = stampSource(deps, [...mateOf.keys()]);
  const read = new Set<string>();
  const drops: PintDropDTO[] = [];
  const finishes: MatesActivityChallenge[] = [];
  let page: Row[] = [];
  let queue: DropStamp[] = [];
  for (;;) {
    const last = page.length >= MATES_ACTIVITY_LIMIT ? second(page[MATES_ACTIVITY_LIMIT - 1]!.loggedAt) : null;
    const reaches = (stamp: string) => last === null || second(stamp).localeCompare(last) >= 0;
    const round = new Set<string>();
    let follow = Math.max(MATES_ACTIVITY_LIMIT - page.length, ROUND_MIN);
    while (queue.length > 0 && follow > 0 && reaches(queue[0]!.createdAt)) {
      const mate = mateOf.get(queue.shift()!.handle);
      if (!mate || read.has(mate)) continue;
      round.add(mate);
      follow -= 1;
    }
    if (round.size === 0) {
      if (queue.length > 0 || stamps.done() || !reaches(stamps.unreadFrom())) break;
      queue = await stamps.more();
      continue;
    }
    const histories = await Promise.all([...round].map(async (mate) => ({
      mate, ...await deps.listMateDrops(mate, readerContext),
    })));
    const live = await deps.stillMutual(viewer, [...round]);
    const complete: MateHistory[] = [];
    for (const history of histories) {
      read.add(history.mate);
      const profile = live.get(history.mate);
      if (!profile) continue;
      const own = history.drops.filter(shareableDrop).filter((drop) => normalizeViewerHandle(drop.handle) === history.mate);
      drops.push(...own);
      if (history.complete) complete.push({ mate: profile, drops: own });
    }
    finishes.push(...(await deps.listChallenges(complete)).filter((finish) => mates.has(normalizeViewerHandle(finish.handle))));
    drops.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
    page = [...drops.slice(0, MATES_ACTIVITY_LIMIT).map((drop) => ({ loggedAt: drop.createdAt, id: drop.id })), ...finishes]
      .sort(newestFirst).slice(0, MATES_ACTIVITY_LIMIT);
  }
  const picked = drops.slice(0, MATES_ACTIVITY_LIMIT);

  const venueIds = [...new Set(picked.map((drop) => drop.venueId))];
  const [venueEntries, verified] = await Promise.all([
    Promise.all(venueIds.map(async (venueId) => [venueId, await deps.venue(venueId)] as const)),
    verifiedPublicContributionIds(picked),
  ]);
  const venues = new Map(venueEntries);
  const pints: MatesActivityPint[] = picked.map((drop) => {
    const venue = venues.get(drop.venueId) ?? { venueId: drop.venueId, name: unresolvedVenueLabel(drop.venueId) };
    const priceGbp = cleanPrice(drop.priceGbp);
    return {
      id: drop.id,
      handle: normalizeViewerHandle(drop.handle),
      venueId: venue.venueId,
      venueName: venue.name,
      venueMapUrl: venueMapUrl(venue.venueId),
      drink: drop.drink,
      measure: cleanDrinkMeasure(drop.measure),
      ...(drop.measureLabel ? { measureLabel: drop.measureLabel } : {}),
      priceGbp,
      ...(verified.has(drop.id) ? { verifiedContributor: true } : {}),
      ...(priceGbp !== null && drop.priceEvidence ? { priceEvidence: drop.priceEvidence } : {}),
      loggedAt: drop.createdAt,
    };
  });
  return [...pints, ...finishes].sort(newestFirst).slice(0, MATES_ACTIVITY_LIMIT);
}
