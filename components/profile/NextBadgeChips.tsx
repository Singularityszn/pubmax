"use client";

import { useEffect, useState } from "react";

import {
  completedCrawlCount,
  crawlQuestChips,
  placeQuestEventChips,
  type CrawlQuestChip,
} from "@/lib/crawlCompletion";
import {
  nextBadgeProgress,
  normalizeHandle,
  profileStats,
  type BadgeProgress,
  type ProfileDrop,
} from "@/lib/profiles";
import { safeLocalStorage } from "@/lib/safeStorage";
import { loadSurfaceJson } from "@/lib/surfaceDataCache";
import { badgeVisitsFrom, type BadgeVisits } from "@/lib/visitBadges";

import "./nextBadgeChips.css";

// Supplied drops can include viewer-permitted history. Never publish them to
// the shared public cache used by the fallback read.

const HANDLE_KEY = "pubmax_handle";
const MAX_CHIPS = 2;

export default function NextBadgeChips({
  handle,
  drops,
  badgeVisits,
  showCrawlsWalked = false,
}: {
  handle?: string;
  drops?: readonly ProfileDrop[];
  badgeVisits?: BadgeVisits;
  showCrawlsWalked?: boolean;
}): React.JSX.Element | null {
  const [loadedQuests, setQuests] = useState<BadgeProgress[]>([]);
  const mine = drops?.filter((drop) => normalizeHandle(drop.handle) === normalizeHandle(handle));
  const quests = mine
    ? nextBadgeProgress(mine, profileStats(mine, 0, badgeVisits)).filter((quest) => quest.current > 0)
    : loadedQuests;
  const [crawlsWalked, setCrawlsWalked] = useState(0);
  const [crawlQuests, setCrawlQuests] = useState<CrawlQuestChip[]>([]);
  const [eventQuests, setEventQuests] = useState<CrawlQuestChip[]>([]);

  useEffect(() => {
    if (drops !== undefined) return;
    const controller = new AbortController();

    async function load() {
      const resolved = normalizeHandle(
        handle ?? safeLocalStorage()?.getItem(HANDLE_KEY) ?? "",
      );
      if (!resolved) return;
      await loadSurfaceJson<unknown>(
        `/api/pint-drops?author=${encodeURIComponent(resolved)}`,
        {
          signal: controller.signal,
          validate: (body) =>
            Boolean(
              body &&
                typeof body === "object" &&
                Array.isArray((body as { drops?: unknown }).drops),
            ),
        },
        (body) => {
          const all: ProfileDrop[] =
            body && typeof body === "object" && Array.isArray((body as { drops?: unknown }).drops)
              ? ((body as { drops: ProfileDrop[] }).drops ?? [])
              : [];
          const mine = all.filter((d) => normalizeHandle(d.handle) === resolved);
          if (controller.signal.aborted) return;
          // A badge with nothing toward it yet is not progress, and "0/1" for
          // being a person read as a gamified level (docs/VOICE.md). Only a
          // badge somebody has started on is named.
          setQuests(
            nextBadgeProgress(mine, profileStats(mine, 0, badgeVisitsFrom(body))).filter((quest) => quest.current > 0),
          );
        },
      );
    }

    void load();
    return () => controller.abort();
  }, [handle, drops]);

  useEffect(() => {
    if (!showCrawlsWalked) return;
    let active = true;
    async function loadWalked() {
      const next = completedCrawlCount();
      const chips = crawlQuestChips();
      const events = placeQuestEventChips();
      if (active) {
        setCrawlsWalked(next);
        setCrawlQuests(chips.filter((chip) => chip.current > 0));
        setEventQuests(events.filter((chip) => chip.current > 0));
      }
    }
    void loadWalked();
    return () => {
      active = false;
    };
  }, [showCrawlsWalked]);

  // Event chips are always returned (time-boxed quests), so they must not alone
  // keep this section mounted when the user has no crawl / badge progress yet.
  const hasWalkedChip =
    showCrawlsWalked && (crawlsWalked > 0 || crawlQuests.length > 0);
  if (quests.length === 0 && !hasWalkedChip) return null;

  return (
    <div className="questChips" aria-label="Next badge progress">
      {quests.length > 0 ? <span className="questChipsKicker">Next badge</span> : null}
      {quests.slice(0, MAX_CHIPS).map((quest) => (
        <span key={quest.badge.id} className="questChip">
          <span className="questChipCount">
            {quest.current}/{quest.target}
          </span>
          {quest.label}
        </span>
      ))}
      {showCrawlsWalked
        ? eventQuests.map((chip) => (
            <span key={chip.id} className="questChip questChipEvent">
              <span className="questChipCount">
                {chip.current}/{chip.target}
              </span>
              {chip.label}
              {chip.windowLabel ? (
                <span className="questChipWindow"> · {chip.windowLabel}</span>
              ) : null}
            </span>
          ))
        : null}
      {showCrawlsWalked
        ? crawlQuests.map((chip) => (
            <span key={chip.id} className="questChip questChipWalked">
              <span className="questChipCount">
                {chip.current}/{chip.target}
              </span>
              {chip.label}
            </span>
          ))
        : null}
      {showCrawlsWalked && crawlsWalked > 0 && crawlQuests.length === 0 ? (
        <span className="questChip questChipWalked">
          <span className="questChipCount">{crawlsWalked}</span>
          Crawls walked
        </span>
      ) : null}
    </div>
  );
}
