"use client";

import { useEffect, useState } from "react";
import { CITIES, type CityId } from "@/lib/cities";
import { cityIdFromVenueId, isNationalBaseVenueId } from "@/lib/cityVenueIds";
import { discardBody } from "@/lib/responseBody";
import { rowsFromSlimPayload } from "@/lib/slimPayload";
import type { TonightPlace } from "@/lib/tonightDestination";

export function useTonightPlaces(venueIds: readonly string[], enabled: boolean, destinationCity: CityId | null = null) {
  const cities = [...new Set([...venueIds.map((id) => cityIdFromVenueId(id) ?? (isNationalBaseVenueId(id) ? null : "london")), destinationCity].filter((id) => id !== null))].sort().join(",");
  const [held, setHeld] = useState<{ cities: string; rows: TonightPlace[] } | null>(null);
  useEffect(() => {
    if (!enabled || !cities) return;
    const controller = new AbortController();
    const paths = Object.values(CITIES).filter((city) => cities.split(",").includes(city.id)).map((city) => city.slimVenuesPath);
    void Promise.allSettled(paths.map(async (path) => {
      const response = await fetch(path, { signal: controller.signal });
      if (!response.ok) {
        discardBody(response);
        throw new Error("Could not read venue positions");
      }
      return (rowsFromSlimPayload(await response.json()) ?? []).flatMap((value): TonightPlace[] => {
        if (!value || typeof value !== "object") return [];
        const row = value as Record<string, unknown>;
        return typeof row.id === "string" && typeof row.lat === "number" && typeof row.lng === "number"
          && Number.isFinite(row.lat) && Number.isFinite(row.lng) && Math.abs(row.lat) <= 90 && Math.abs(row.lng) <= 180
          ? [{ id: row.id, lat: row.lat, lng: row.lng }] : [];
      });
    })).then((results) => {
      if (!controller.signal.aborted) setHeld({ cities, rows: results.flatMap((result) => result.status === "fulfilled" ? result.value : []) });
    });
    return () => controller.abort();
  }, [cities, enabled]);
  return { rows: held?.cities === cities ? held.rows : [], loading: enabled && Boolean(cities) && held?.cities !== cities };
}
