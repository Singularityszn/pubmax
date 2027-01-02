"use client";

import { useEffect, useState } from "react";

import { isNationalBaseVenueId } from "@/lib/cityVenueIds";
import { loadSurfaceJson } from "@/lib/surfaceDataCache";
import { directVenueImageUrl } from "@/lib/venueImages";

type Cover = { imageUrl: string; kind: string; point: { lat: number; lng: number } | null };

type Read = (body: unknown, id: string) => Cover | null;

/** The reader for a national pub brings the club catalogue, so it loads only when a Plan has such a pub. */
const loadNationalRead = (): Promise<Read> => import("@/lib/ukBasePubById").then(({ parseUkBaseRestoreResponse }) => (body, id) => {
  const pub = parseUkBaseRestoreResponse(body, id);
  return pub && pub.id === id ? { imageUrl: "", kind: pub.kind, point: { lat: pub.lat, lng: pub.lng } } : null;
}, () => () => null);

function coverFromVenueBody(body: unknown): Cover | null {
  if (!body || typeof body !== "object") return null;
  const venue = (body as { venue?: unknown }).venue;
  if (!venue || typeof venue !== "object") return null;
  const row = venue as { imageUrl?: unknown; kind?: unknown; latitude?: unknown; longitude?: unknown };
  return {
    imageUrl: typeof row.imageUrl === "string" ? directVenueImageUrl(row.imageUrl.trim()) : "",
    kind: typeof row.kind === "string" && row.kind ? row.kind : "pub",
    point: typeof row.latitude === "number" && Number.isFinite(row.latitude)
      && typeof row.longitude === "number" && Number.isFinite(row.longitude)
      ? { lat: row.latitude, lng: row.longitude }
      : null,
  };
}

export function usePlanCover(venueId: string | null): Cover | null | undefined {
  const [cover, setCover] = useState<{ venueId: string; value: Cover | null } | null>(null);
  useEffect(() => {
    if (!venueId) return;
    const controller = new AbortController();
    const national = isNationalBaseVenueId(venueId);
    const nationalRead = national ? loadNationalRead() : null;
    void loadSurfaceJson<unknown>(
      `/api/${national ? "uk-base" : "venue"}/${encodeURIComponent(venueId)}`,
      { signal: controller.signal, validate: () => true },
      (body) => {
        if (!nationalRead) return setCover({ venueId, value: coverFromVenueBody(body) });
        void nationalRead.then((read) => {
          if (!controller.signal.aborted) setCover({ venueId, value: read(body, venueId) });
        });
      },
    ).then((outcome) => {
      if (outcome === "failed" && !controller.signal.aborted) {
        setCover({ venueId, value: null });
      }
    }).catch(() => {
      if (!controller.signal.aborted) setCover({ venueId, value: null });
    });
    return () => controller.abort();
  }, [venueId]);
  return cover && cover.venueId === venueId ? cover.value : undefined;
}
