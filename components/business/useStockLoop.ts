"use client";

import { useCallback, useEffect, useReducer, useState } from "react";

import { saveGate, stockReads, stockSaves, type Answer, type SaveRequest } from "@/components/business/stockLoop";
import { authedActionFetch } from "@/lib/authedFetch";
import type { BusinessOrders } from "@/lib/pubOrders";
import type { BusinessStock } from "@/lib/pubStock";
import { discardBody } from "@/lib/responseBody";

/** Two phones in one cellar stay this close. */
const REFRESH_MS = 30_000;
/** A save with no answer by now has failed. It never holds its item, or the reads, for longer. */
const SAVE_WAIT_MS = 15_000;

async function get<T>(path: string): Promise<T | null> {
  try {
    const response = await authedActionFetch(path, {}, { requiresIdentity: true });
    if (response.ok) return await response.json() as T;
    discardBody(response);
  } catch {
    // The caller keeps what it last read.
  }
  return null;
}

async function send({ path, method, body }: SaveRequest): Promise<Answer> {
  const wait = new AbortController();
  const timer = window.setTimeout(() => wait.abort(), SAVE_WAIT_MS);
  try {
    const response = await authedActionFetch(path, {
      method, headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: wait.signal,
    }, { requiresIdentity: true });
    return { status: response.status, body: await response.json().catch(() => null) };
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

/**
 * One pub's supplier orders and the saves of its Stock screen. The orders are read with the stock: again on a timer,
 * when the page shows and after each save, and never while a save is out. The stock itself is the Count's own read:
 * `readStock` reads it again and `changeStock` shows a saved change at once. Both must keep one identity.
 * Give the component a `key` of the pub, so another pub starts clean.
 */
export function useStockLoop(venueId: string, readStock: () => void, changeStock: (next: (held: BusinessStock) => BusinessStock) => void) {
  const [orders, setOrders] = useState<BusinessOrders | null>(null);
  const [, draw] = useReducer((turn: number) => turn + 1, 0);
  const [{ read, reads, saves }] = useState(() => {
    const path = `/api/business/orders?venueId=${encodeURIComponent(venueId)}`;
    const gate = saveGate();
    const reads = stockReads({ gate, get: () => get<BusinessOrders>(path), onRead: (next) => { if (next) setOrders(next); } });
    const read = () => {
      if (gate.idle()) readStock();
      return reads.read();
    };
    return { read, reads, saves: stockSaves({ send, gate, onChange: draw, read: () => void read() }) };
  });

  useEffect(() => {
    reads.start();
    // The stock has its own first read.
    void reads.read();
    const onShow = () => { if (!document.hidden) void read(); };
    const timer = window.setInterval(onShow, REFRESH_MS);
    document.addEventListener("visibilitychange", onShow);
    return () => {
      reads.stop();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onShow);
    };
  }, [read, reads]);

  return {
    /** Null until the first read. */
    orders,
    saves,
    /** Show a saved change at once. The next read replaces it. */
    changeStock,
    changeOrders: useCallback((next: (held: BusinessOrders) => BusinessOrders) => setOrders((held) => (held ? next(held) : held)), []),
  };
}
export type StockLoop = ReturnType<typeof useStockLoop>;
