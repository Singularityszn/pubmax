"use client";

import { useEffect, useState } from "react";

import type { CheapestPintPack, CheapestPintPackScope } from "@/lib/cheapestPintScope";
import type { CityId } from "@/lib/cities";

const packs = new Map<string, Promise<CheapestPintPack | null>>();

/** One read per city and scope. A failed read is dropped, so the next caller tries again. Never rejects. */
export function readCheapestPintPack(cityId: CityId, scope: CheapestPintPackScope): Promise<CheapestPintPack | null> {
  const key = `${cityId}/${scope}`;
  let pending = packs.get(key);
  if (!pending) {
    pending = fetch(`/api/cheapest-pints/${key}`)
      .then((response) => (response.ok ? (response.json() as Promise<CheapestPintPack | null>) : null))
      .catch(() => null);
    void pending.then((pack) => {
      if (!pack) packs.delete(key);
    });
    packs.set(key, pending);
  }
  return pending;
}

/**
 * The city's pack. A reader who shared a location needs every row, and the
 * rest need only the city's own answer. The pack held stays up while a wider
 * one loads, so the card does not blink when a location arrives.
 */
export function useCheapestPintPack(cityId: CityId, scope: CheapestPintPackScope | null): CheapestPintPack | null {
  const [pack, setPack] = useState<CheapestPintPack | null>(null);
  useEffect(() => {
    if (!scope) return;
    let cancelled = false;
    void readCheapestPintPack(cityId, scope).then((next) => {
      if (!cancelled && next) setPack(next);
    });
    return () => {
      cancelled = true;
    };
  }, [cityId, scope]);
  return pack?.cityId === cityId ? pack : null;
}
