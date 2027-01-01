"use client";

import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";

import { moment } from "@/components/business/moment";
import { openTabs, tabChanges, tabOpening, type OwnTab, type ShownTab, type TabAnswer, type TabTrouble } from "@/components/business/tabChanges";
import { ShiftId, shiftHeaders, useBusinessRead } from "@/components/business/useBusinessRead";
import { authedActionFetch } from "@/lib/authedFetch";
import type { BusinessTabs, NotInStock, TabChange } from "@/lib/pubTabs";

/** Two phones on one bar stay this close. */
const REFRESH_MS = 20_000;

async function sendTab(venueId: string, method: "POST" | "PATCH", body: Record<string, unknown>, stop: AbortSignal, shift: string | null): Promise<TabAnswer> {
  try {
    const response = await authedActionFetch("/api/business/tabs", {
      method, headers: { ...shiftHeaders(shift), "content-type": "application/json" }, body: JSON.stringify({ venueId, ...body }), signal: stop,
    }, { requiresIdentity: true });
    return { status: response.status, body: await response.json().catch(() => null) };
  } catch {
    return null;
  }
}

const without = <T,>(held: Record<string, T>, id: string): Record<string, T> =>
  Object.fromEntries(Object.entries(held).filter(([key]) => key !== id));

/** A pub's tabs for the bar: read again on a timer and when the page shows, while `shown`, and changed one tap at a time. */
export function usePubTabs(venueId: string, shown: boolean, onChanged: () => void) {
  // The screen shows the open tabs, so it asks for no closed tab.
  const shift = useContext(ShiftId);
  const { data, began, refresh, failed } = useBusinessRead<BusinessTabs>(`/api/business/tabs?venueId=${encodeURIComponent(venueId)}&tabs=open`, REFRESH_MS, false, !shown);
  const [mine, setMine] = useState<Record<string, OwnTab>>({});
  const [troubles, setTroubles] = useState<Record<string, TabTrouble>>({});
  const [notInStock, setNotInStock] = useState<readonly NotInStock[]>([]);
  const [saving, setSaving] = useState<Record<string, true>>({});
  const open = useMemo(() => (data?.ready ? openTabs(data.open, began, mine) : []), [data, began, mine]);

  const took = useCallback((tab: ShownTab) => {
    setMine((held) => ((held[tab.id]?.tab.revision ?? -1) > tab.revision ? held : { ...held, [tab.id]: { tab, at: moment() } }));
    // A tab that closed or was voided has left the open tabs.
    if (tab.status !== "open") refresh();
    onChanged();
  }, [refresh, onChanged]);
  const [changes] = useState(() => tabChanges({
    send: async ({ key, id, revision, change }, stop) => {
      const answer = await sendTab(venueId, "PATCH", { key, id, revision, change }, stop, shift);
      if (change.type === "add" && answer?.status === 200) {
        const now = (answer.body as { notInStock?: NotInStock[] } | null)?.notInStock;
        // With no answer about the stock, a line on screen stays.
        if (now) setNotInStock((held) => [...held.filter((drink) => !change.lines.some((line) => line.field === drink.field)), ...now]);
      }
      return answer;
    },
    onTab: took,
    onTrouble: (id, next) => {
      setTroubles((held) => (next ? { ...held, [id]: next } : without(held, id)));
      // After a lost answer the tab on screen may be behind the pub's database. Read it, so the person sees what was saved.
      if (next?.kind === "failed" && next.again) refresh();
    },
    onSaving: (id, now) => setSaving((held) => (now ? { ...held, [id]: true } : without(held, id))),
  }));
  const [opening] = useState(() => tabOpening({ send: (attempt, stop) => sendTab(venueId, "POST", attempt, stop, shift) }));
  useEffect(() => changes.see(open));
  // The person can go and link a cost or add a stock line. When the tabs show again, ask which drinks still take no stock.
  const warned = useRef(notInStock);
  useEffect(() => { warned.current = notInStock; });
  useEffect(() => {
    const asked = warned.current;
    if (!shown || asked.length === 0) return;
    const controller = new AbortController();
    const query = new URLSearchParams([["venueId", venueId], ["tabs", "open"], ...asked.map(({ field }) => ["stock", field])]);
    void authedActionFetch(`/api/business/tabs?${query}`, { headers: shiftHeaders(shift), signal: controller.signal }, { requiresIdentity: true })
      .then(async (response) => (response.ok ? (await response.json() as { notInStock?: NotInStock[] }).notInStock : undefined))
      .then((now) => {
        // A round that went on while this was out has the newer answer, so its drinks are left alone.
        if (now && !controller.signal.aborted) setNotInStock((held) => held.flatMap((drink) => (asked.includes(drink) ? now.filter(({ field }) => field === drink.field) : [drink])));
      })
      .catch(() => { /* The line stays. The next time the tabs show asks again. */ });
    return () => controller.abort();
  }, [shown, venueId, shift]);

  // A trouble outlives its tab only when it is the news that the tab is no longer open.
  const shownTroubles = useMemo(() => Object.values(troubles).filter((trouble) =>
    (trouble.kind === "changed" && trouble.tab.status !== "open") || open.some((tab) => tab.id === trouble.tab.id)), [troubles, open]);

  return {
    failed, refresh, waiting: data === null,
    /** Null until the first read, and when the pub has no tabs table yet. */
    tabs: useMemo(() => (data?.ready ? { ...data, open } : null), [data, open]),
    /** What went wrong with the last change to a tab, for each tab the person has not been told about. */
    troubles: shownTroubles,
    /** The drinks sold here that did not come off the stock, and what each one needs first. */
    notInStock,
    /** The tabs with a change that is out or waits its turn. */
    saving,
    /** The person leaves a tab, or the list. They have read what went wrong with it, and that a tab is no longer open. */
    leave: useCallback((id: string | null) => setTroubles((held) => Object.fromEntries(Object.entries(held)
      .filter(([key, trouble]) => key !== id && !(trouble.kind === "changed" && trouble.tab.status !== "open")))), []),
    /** One change to one tab. Answers the saved tab, or null when nothing was written. */
    change: useCallback((id: string, make: (tab: ShownTab) => TabChange | null) => changes.change(id, make), [changes]),
    /** Opens a tab for a place. Answers the tab, or what to tell the person. */
    open: useCallback(async (label: string): Promise<ShownTab | string> => {
      const answer = await opening(label);
      if ("message" in answer) {
        // The tab may be open all the same. The read shows it, and the same place again opens no second one.
        if (answer.lost) refresh();
        return answer.message;
      }
      took(answer.tab);
      refresh();
      return answer.tab;
    }, [opening, took, refresh]),
  };
}
