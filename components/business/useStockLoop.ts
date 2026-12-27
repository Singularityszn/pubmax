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
 * One pub's stock and supplier orders for the Stock screen: read together, read again on a timer and when the page
 * shows, and never while a save is out. Give the component a `key` of the pub, so another pub starts clean.
 */
export function useStockLoop(venueId: string) {
  const [stock, setStock] = useState<BusinessStock | null>(null);
  const [orders, setOrders] = useState<BusinessOrders | null>(null);
  const [failed, setFailed] = useState(false);
  const [, draw] = useReducer((turn: number) => turn + 1, 0);
  const [{ gate, reads, saves }] = useState(() => {
    const query = `?venueId=${encodeURIComponent(venueId)}`;
    const gate = saveGate();
    const reads = stockReads({
      gate,
      get: () => Promise.all([get<BusinessStock>(`/api/business/stock${query}`), get<BusinessOrders>(`/api/business/orders${query}`)]),
      onRead: ([nextStock, nextOrders]) => {
        if (nextStock) setStock(nextStock);
        if (nextOrders) setOrders(nextOrders);
        setFailed(!nextStock);
      },
    });
    return { gate, reads, saves: stockSaves({ send, gate, onChange: draw, read: () => void reads.read() }) };
  });

  useEffect(() => {
    reads.start();
    void reads.read();
    const onShow = () => { if (!document.hidden) void reads.read(); };
    const timer = window.setInterval(onShow, REFRESH_MS);
    document.addEventListener("visibilitychange", onShow);
    return () => {
      reads.stop();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onShow);
    };
  }, [reads]);

  return {
    /** Null until the first read. Kept while a later read fails. */
    stock,
    /** Null until the first read. */
    orders,
    /** True when the last read of the stock failed. */
    failed,
    /** Read both again now, unless a save is out. */
    read: reads.read,
    gate,
    saves,
    /** Show a saved change at once. The next read replaces it. */
    changeStock: useCallback((next: (held: BusinessStock) => BusinessStock) => setStock((held) => (held ? next(held) : held)), []),
    changeOrders: useCallback((next: (held: BusinessOrders) => BusinessOrders) => setOrders((held) => (held ? next(held) : held)), []),
  };
}
export type StockLoop = ReturnType<typeof useStockLoop>;
