"use client";

import { useEffect, useMemo, useSyncExternalStore } from "react";

import { useAuth } from "@/components/auth/authContext";
import type { DrinkCategory } from "@/lib/drinks";
import { heldPriceFor, heldPriceIsFromToday, noteHeldPriceSeen, subscribeHeldPrices, type HeldPrice } from "@/lib/heldPrice";

export type HeldPriceHere = HeldPrice & { fromToday: boolean };

/** The price this person saved on this phone for this pub and drink. Null until we know who is here. */
export function useHeldPrice(venueId: string, category: DrinkCategory): HeldPriceHere | null {
  const { user, loading, configured, supabaseAuthState } = useAuth();
  const owner = user?.id ?? null;
  const known = !loading && (owner !== null || (configured && supabaseAuthState === "signed-out"));
  const row = useSyncExternalStore(
    subscribeHeldPrices,
    () => {
      const held = known ? heldPriceFor(venueId, category, owner) : null;
      return held && JSON.stringify({ ...held, fromToday: heldPriceIsFromToday(held) });
    },
    () => null,
  );
  const held = useMemo(() => row === null ? null : JSON.parse(row) as HeldPriceHere, [row]);
  const guestPriceId = held?.owner === null ? held.id : null;
  useEffect(() => {
    if (guestPriceId) noteHeldPriceSeen(guestPriceId);
  }, [guestPriceId]);
  return held;
}
