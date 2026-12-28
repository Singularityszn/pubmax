"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";

import { useBusinessRead, type BusinessRead } from "@/components/business/useBusinessRead";
import type { BusinessPrices } from "@/lib/businessPrices";

/** A changed price reaches a phone that is already open this soon. */
const REFRESH_MS = 30_000;

type Held = { read: BusinessRead<BusinessPrices>; show: () => () => void };
const Prices = createContext<Held | null>(null);

/**
 * One read of the pub's price list for the whole business page, so Prices and the tabs never hold two answers.
 * It is read only while a part that shows it is on screen.
 */
export function PubPricesProvider({ venueId, children }: { venueId: string; children: React.ReactNode }) {
  const [shown, setShown] = useState(0);
  const { data, at, began, failed, refresh, change } = useBusinessRead<BusinessPrices>(
    `/api/business/prices?venueId=${encodeURIComponent(venueId)}`, REFRESH_MS, false, shown === 0);
  const show = useCallback(() => {
    setShown((count) => count + 1);
    return () => setShown((count) => count - 1);
  }, []);
  const held = useMemo(() => ({ read: { data, at, began, failed, refresh, change }, show }), [data, at, began, failed, refresh, change, show]);
  return <Prices value={held}>{children}</Prices>;
}

/** The pub's price list, read again on a timer and when the page shows, while `shown`. */
export function usePubPrices(shown: boolean): BusinessRead<BusinessPrices> {
  const held = useContext(Prices);
  if (!held) throw new Error("usePubPrices needs a PubPricesProvider above it.");
  const { show } = held;
  useEffect(() => (shown ? show() : undefined), [shown, show]);
  return held.read;
}
