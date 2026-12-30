"use client";

import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";

import { moment } from "@/components/business/moment";
import { changeStock } from "@/components/business/stockChange";
import { countStep, startCount, type CountEvent, type LineCount } from "@/components/business/stockCount";
import { ShiftId, shiftHeaders } from "@/components/business/useBusinessRead";
import { captureProviderAccount } from "@/lib/authProviderRevision";
import type { StockLine } from "@/lib/pubStock";
import { discardBody } from "@/lib/responseBody";

/** A count is sent once the tapping pauses, so ten taps are one save. */
const SAVE_AFTER_MS = 500;

/** The key of one attempt to save a count. "Retry" sends it again, and the server books a count once for each key. */
const newAttempt = (): string => `count:${crypto.randomUUID()}`;

/** What the server said about a count, as an event for the line. */
async function countAnswer(response: Response | null): Promise<CountEvent> {
  if (response?.ok || response?.status === 409) {
    const body = await response.json().catch(() => null) as { line?: StockLine | null; details?: { line?: StockLine | null } } | null;
    return response.ok ? { type: "saved", line: body?.line ?? null, at: moment() } : { type: "refused", line: body?.details?.line ?? null, at: moment() };
  }
  if (response) discardBody(response);
  return response?.status === 400 ? { type: "gone" } : { type: "lost" };
}

/**
 * The counts of one pub's Stock screen. It holds what `countStep` answers for each line and does what that asks: it
 * sends a count, starts the pause, reads the list again. Every decision is in `countStep`.
 *
 * `lines` is the newest read of the list that succeeded, a new list for each read, and `began` is the `moment` that
 * read was asked for. A read that fails keeps the last one, so it changes nothing here. `readAgain` reads the list quietly.
 * Give the component a `key` of the pub, so another pub starts clean.
 */
export function useStockCounts(venueId: string, lines: readonly StockLine[] | null, began: number, readAgain: () => void) {
  const shift = useContext(ShiftId);
  const [owner] = useState(captureProviderAccount);
  const held = useRef(new Map<string, LineCount>());
  const pauses = useRef(new Map<string, number>());
  const [shown, setShown] = useState<ReadonlyMap<string, LineCount>>(new Map());
  const act = useRef<(id: string, event: CountEvent) => void>(() => {});

  useLayoutEffect(() => {
    act.current = (id, event) => {
      const now = held.current.get(id);
      if (!now || !owner.same()) return;
      const step = countStep(now, event, newAttempt);
      held.current.set(id, step.state);
      setShown(new Map(held.current));
      if (step.wait) {
        window.clearTimeout(pauses.current.get(id));
        pauses.current.set(id, window.setTimeout(() => act.current(id, { type: "pause" }), SAVE_AFTER_MS));
      }
      if (step.send) void changeStock(venueId, "PATCH", { id, ...step.send }, shiftHeaders(shift)).then(countAnswer).then((answer) => act.current(id, answer));
      if (step.read) readAgain();
    };
  }, [venueId, readAgain, owner, shift]);

  // Each read that succeeded goes to its lines as one event. A line the list no longer holds leaves with its count.
  useLayoutEffect(() => {
    if (!lines) return;
    const listed = new Set(lines.map((line) => line.id));
    for (const id of [...held.current.keys()]) if (!listed.has(id)) held.current.delete(id);
    for (const line of lines) {
      if (held.current.has(line.id)) act.current(line.id, { type: "read", line, began, at: moment() });
      else held.current.set(line.id, startCount(line, moment()));
    }
    setShown(new Map(held.current));
  }, [lines, began]);

  useEffect(() => {
    const counts = held.current;
    const timers = pauses.current;
    for (const id of [...counts.keys()]) act.current(id, { type: "open" });
    return () => {
      for (const timer of timers.values()) window.clearTimeout(timer);
      for (const id of [...counts.keys()]) act.current(id, { type: "close" });
    };
  }, []);

  return {
    /** Each line of the list, in its order, with its count. */
    counts: (lines ?? []).map((line) => shown.get(line.id) ?? startCount(line)),
    tap: useCallback((id: string, by: number) => act.current(id, { type: "tap", by }), []),
    retry: useCallback((id: string) => act.current(id, { type: "retry" }), []),
    /** The answer to a delivery or waste brought the line as it is now. */
    line: useCallback((line: StockLine) => act.current(line.id, { type: "line", line, at: moment() }), []),
  };
}
