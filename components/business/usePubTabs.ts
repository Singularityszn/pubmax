"use client";

import { useCallback, useEffect, useState } from "react";

import { tabChanges, type ShownTab, type TabAnswer, type TabTrouble } from "@/components/business/tabChanges";
import { useBusinessRead } from "@/components/business/useBusinessRead";
import { errorMessageFrom } from "@/lib/apiErrorMessage";
import { authedActionFetch } from "@/lib/authedFetch";
import type { BusinessTabs, TabChange } from "@/lib/pubTabs";

/** Two phones on one bar stay this close. */
const REFRESH_MS = 20_000;

/** The answer to one of this phone's own changes, and when it came. */
type Mine = { tab: ShownTab; at: number };

async function sendTab(venueId: string, method: "POST" | "PATCH", body: Record<string, unknown>): Promise<TabAnswer> {
  try {
    const response = await authedActionFetch("/api/business/tabs", {
      method, headers: { "content-type": "application/json" }, body: JSON.stringify({ venueId, ...body }),
    }, { requiresIdentity: true });
    return { status: response.status, body: await response.json().catch(() => null) };
  } catch {
    return null;
  }
}

/**
 * The open tabs as this phone knows them. A read that began before one of our changes landed can end after it,
 * so our own answer wins over a read that holds an older revision, and a tab we just opened shows before a read has it.
 */
function openNow(data: BusinessTabs, mine: Record<string, Mine>, readAt: number): ShownTab[] {
  const read = new Set([...data.open, ...data.closed].map((tab) => tab.id));
  const open = data.open.map((tab) => {
    const ours = mine[tab.id]?.tab;
    return ours && ours.revision > tab.revision ? ours : tab;
  });
  const fresh = Object.values(mine).filter((ours) => !read.has(ours.tab.id) && ours.at > readAt).map((ours) => ours.tab);
  return [...open, ...fresh].filter((tab) => tab.status === "open");
}

/** A pub's tabs for the bar: read again on a timer and when the page shows, and changed one tap at a time. */
export function usePubTabs(venueId: string) {
  const { data, at, refresh } = useBusinessRead<BusinessTabs>(`/api/business/tabs?venueId=${encodeURIComponent(venueId)}`, REFRESH_MS);
  const [mine, setMine] = useState<Record<string, Mine>>({});
  const [trouble, setTrouble] = useState<TabTrouble | null>(null);
  const [saving, setSaving] = useState(0);
  const open = data?.ready ? openNow(data, mine, at) : [];

  const took = useCallback((tab: ShownTab) => {
    setMine((held) => ((held[tab.id]?.tab.revision ?? -1) > tab.revision ? held : { ...held, [tab.id]: { tab, at: Date.now() } }));
    // A tab that closed or was voided moves the night's count.
    if (tab.status !== "open") refresh();
  }, [refresh]);
  const [changes] = useState(() => tabChanges({
    send: ({ key, id, revision, change }) => sendTab(venueId, "PATCH", { key, id, revision, change }),
    onTab: took,
    onTrouble: (next) => {
      setTrouble(next);
      // After a lost answer the tab on screen may be behind the pub's database. Read it, so the person sees what was saved.
      if (next?.kind === "failed" && next.again) refresh();
    },
  }));
  useEffect(() => changes.see(open));

  return {
    /** Null until the first read, and when the pub has no tabs table yet. */
    tabs: data?.ready ? { ...data, open } : null,
    trouble,
    saving: saving > 0,
    clearTrouble: useCallback(() => setTrouble(null), []),
    /** One change to one tab. Answers the saved tab, or null when nothing was written. */
    change: useCallback(async (id: string, make: (tab: ShownTab) => TabChange | null) => {
      setSaving((count) => count + 1);
      const saved = await changes.change(id, make);
      setSaving((count) => count - 1);
      return saved;
    }, [changes]),
    /** Opens a tab for a place. `key` names the attempt: send the same one again after a lost answer. Answers the tab, or what to tell the person. */
    open: useCallback(async (label: string, key: string): Promise<ShownTab | string> => {
      const answer = await sendTab(venueId, "POST", { key, label });
      const tab = (answer?.body as { tab?: ShownTab } | null)?.tab;
      if (answer?.status !== 201 || !tab) return errorMessageFrom(answer?.body, "That did not save.");
      took(tab);
      refresh();
      return tab;
    }, [venueId, took, refresh]),
  };
}
