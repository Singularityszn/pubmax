"use client";

import { useCallback, useEffect, useState } from "react";

import { useAuth } from "@/components/auth/AuthProvider";
import { useViewerHandle } from "@/components/auth/useViewerHandle";
import { authedFetch } from "@/lib/authedFetch";
import { readContributionDoor } from "@/lib/contributionGateStatus";
import { readProgress } from "@/lib/crawlCompletion";
import { deviceNightsAreSomebodyElses } from "@/lib/deviceAccountIdentity";
import type { DiaryEntryDTO } from "@/lib/diary";
import type { PintDropDTO } from "@/lib/feed";
import { readNightsKept } from "@/lib/nightsKept";
import { palYearFacts, type PalYearFacts } from "@/lib/palYear";
import { londonDayKey } from "@/lib/pintContributions";
import { discardBody } from "@/lib/responseBody";
import { safeLocalStorage } from "@/lib/safeStorage";
import { yearJourney, yearJourneyNames, type YearJourney } from "@/lib/yearJourney";

// What the Year in Pints reads. The nights and crawls come from this device.
// The Diary and the person's own Pint Drops come from their account, only once
// the section is near the screen, and only while they let their Pal read them
// (the taste read). A read that fails is said on the screen, never counted as
// an empty year. Everything is held against the account it was read for, so a
// switch of account never shows the last person's year.

// A crawl holds pub ids and no names. Two are named for the lines, and the
// rest only when the person opens the story.
const LINE_NAMES = 2;
const STORY_NAMES = 12;

type Account = { drops: PintDropDTO[]; diary: DiaryEntryDTO[]; missing: boolean };
type Contributions = { pricesMapped: number; boroughs: number };

async function readJson(path: string, signal: AbortSignal, requiresIdentity: boolean): Promise<Record<string, unknown> | null> {
  try {
    const response = await authedFetch(path, { signal }, { requiresIdentity });
    if (!response.ok) {
      discardBody(response);
      return null;
    }
    return (await response.json()) as Record<string, unknown>;
  } catch {
    return null;
  }
}

async function readContributions(handle: string, year: number, signal: AbortSignal): Promise<Contributions | null> {
  const body = await readJson(`/api/pint-drops/stats?handle=${encodeURIComponent(handle)}&year=${year}`, signal, false);
  if (!body) return null;
  const stats = body.stats as { pintsMapped?: unknown; byBorough?: unknown } | undefined;
  return {
    pricesMapped: typeof stats?.pintsMapped === "number" ? stats.pintsMapped : 0,
    boroughs: Array.isArray(stats?.byBorough) ? stats.byBorough.length : 0,
  };
}

async function readAccount(handle: string | null, signal: AbortSignal): Promise<Account> {
  const [diary, drops] = await Promise.all([
    readJson("/api/diary?tags=0", signal, true),
    handle ? readJson(`/api/pint-drops?author=${encodeURIComponent(handle)}`, signal, true) : null,
  ]);
  // An account that still owes a handle has no Diary yet. That is an answer.
  const gated = Boolean(diary && readContributionDoor(diary));
  return {
    diary: Array.isArray(diary?.entries) ? (diary.entries as DiaryEntryDTO[]) : [],
    drops: Array.isArray(drops?.drops) ? (drops.drops as PintDropDTO[]) : [],
    missing: (!gated && diary?.status !== "ready") || Boolean(handle && !Array.isArray(drops?.drops)),
  };
}

async function venueName(venueId: string, signal: AbortSignal): Promise<string | null> {
  const body = await readJson(`/api/venue/${encodeURIComponent(venueId)}`, signal, false);
  const name = (body?.venue as { name?: unknown } | undefined)?.name;
  return typeof name === "string" && name.trim() ? name.trim() : null;
}

export type YearRead = {
  facts: PalYearFacts;
  journey: YearJourney;
  names: Readonly<Record<string, string>>;
  /** The person's own photo of a pub, by venue id. */
  photos: Readonly<Record<string, string>>;
  /** The London day the year was read on. */
  today: string;
  /** The account's records have not all answered yet. */
  reading: boolean;
  /** An account read failed, so the counts are short. */
  missing: boolean;
};

function deviceRecords(userId: string | null) {
  const storage = safeLocalStorage();
  const hidden = deviceNightsAreSomebodyElses(storage, userId);
  const today = londonDayKey(new Date());
  return {
    hidden,
    today,
    year: Number(today.slice(0, 4)),
    nightsKeptDays: hidden ? [] : readNightsKept(storage).days,
    crawls: hidden ? [] : Object.values(readProgress(storage).crawls),
  };
}

export function useYearRecords({ near, readsAccount, storyOpen }: {
  /** The section is close enough to the screen to be worth the account reads. */
  near: boolean;
  readsAccount: boolean;
  storyOpen: boolean;
}): { read: YearRead | null; retry: () => void } {
  const handle = useViewerHandle();
  const { user, identityResolved } = useAuth();
  const userId = user?.id ?? null;
  const owner = userId ?? "device";
  const scope = `${owner}:${handle ?? ""}`;
  const [device, setDevice] = useState<{ owner: string; scope: string; records: ReturnType<typeof deviceRecords>; mapped: Contributions | null } | null>(null);
  const [account, setAccount] = useState<(Account & { scope: string }) | null>(null);
  const [found, setFound] = useState<Record<string, string>>({});
  const [attempt, setAttempt] = useState(0);
  const signedIn = Boolean(user);

  useEffect(() => {
    const controller = new AbortController();
    const records = deviceRecords(userId);
    void (async () => {
      const mapped = handle && !records.hidden ? await readContributions(handle, records.year, controller.signal) : null;
      if (!controller.signal.aborted) setDevice({ owner, scope, records, mapped });
    })();
    return () => controller.abort();
  }, [handle, owner, scope, userId]);

  const wantsAccount = readsAccount && signedIn;
  useEffect(() => {
    if (!near || !identityResolved || !wantsAccount) return;
    const controller = new AbortController();
    void readAccount(handle, controller.signal).then((next) => {
      if (!controller.signal.aborted) setAccount({ ...next, scope });
    });
    return () => controller.abort();
  }, [near, identityResolved, wantsAccount, handle, scope, attempt]);

  let read: YearRead | null = null;
  // A handle can arrive after its account. The year stays up for the same person while it does.
  if (identityResolved && device?.owner === owner) {
    const mine = wantsAccount && account?.scope === scope ? account : null;
    const { records } = device;
    const journey = yearJourney({ ...records, diary: mine?.diary ?? [], drops: mine?.drops ?? [] });
    const reading = wantsAccount && !mine;
    const photos: Record<string, string> = {};
    for (const drop of mine?.drops ?? []) {
      const photo = drop.venuePhotoUrl ?? drop.pintPhotoUrl;
      if (photo && londonDayKey(drop.createdAt).startsWith(`${records.year}-`)) photos[drop.venueId] ??= photo;
    }
    read = {
      facts: palYearFacts({
        year: records.year, nightsKeptDays: records.nightsKeptDays, crawls: records.crawls,
        contributions: device.scope === scope ? device.mapped : null, pubsVisited: reading || mine?.missing ? 0 : journey.pubs,
      }),
      journey,
      names: { ...found, ...yearJourneyNames(journey) },
      photos,
      today: records.today,
      reading,
      missing: mine?.missing ?? false,
    };
  }

  const wanted = read
    ? [...new Set([
        read.facts.favourite?.venueId,
        read.facts.firstNight?.firstStopVenueId,
        ...(storyOpen ? [...read.journey.topPubs, ...read.journey.timeline.flatMap((day) => day.visits)].map((row) => row.venueId) : []),
      ])].filter((id): id is string => Boolean(id)).slice(0, storyOpen ? STORY_NAMES : LINE_NAMES)
    : [];
  const unnamed = wanted.filter((id) => !read?.names[id]).join(" ");
  useEffect(() => {
    if (!unnamed) return;
    const controller = new AbortController();
    void Promise.all(unnamed.split(" ").map(async (id) => [id, await venueName(id, controller.signal)] as const)).then((rows) => {
      const named = rows.filter((row): row is readonly [string, string] => row[1] !== null);
      if (!controller.signal.aborted && named.length > 0) setFound((current) => ({ ...current, ...Object.fromEntries(named) }));
    });
    return () => controller.abort();
  }, [unnamed]);

  const retry = useCallback(() => {
    setAccount(null);
    setAttempt((current) => current + 1);
  }, []);
  return { read, retry };
}
