import "server-only";

import { openingHoursAreFresh } from "@/lib/planRouteEvidence";
import { palPlaceInQuery } from "@/lib/palPlaces";
import { areaCircleForAsk } from "@/lib/concierge/areaCircle";
import {
  deskAnswerHeadline,
  deskEmptyLine,
  deskPatchQuery,
  deskWidenCaption,
  rankDeskNearMe,
  DESK_KIND_FILTERS,
  DESK_TIME_ZONE,
  type DeskCard,
  type DeskKindFilter,
  DESK_WIFI_UNKNOWN,
} from "@/lib/nearDesk";
import { CENTRAL_PATCH, NIGHT_PATCHES } from "@/lib/nightPatches";
import { loadLondonDeskPack } from "@/lib/ask/deskVenues.server";
import type { AskToolArgs, AskToolContext, AskToolResult } from "@/lib/ask/toolContract";
import type { AskCard, AskSource } from "@/lib/ask/types";
import { venueDirectionsUrl } from "@/lib/venueJourney";

const WORK_SPOT_DIRECTORY: AskSource = { label: "OpenStreetMap", kind: "directory" };

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function limitOf(value: unknown, fallback: number, cap: number): number {
  const raw = typeof value === "number" && Number.isFinite(value) ? value : fallback;
  return Math.min(cap, Math.max(1, Math.floor(raw)));
}

type LondonDeskArea = {
  label: string;
  lat: number;
  lng: number;
  patchId: string | null;
};

function normaliseArea(value: string): string {
  return value.trim().toLocaleLowerCase().replace(/\s+/g, " ");
}

function londonDeskArea(area: string | null): LondonDeskArea | null {
  const wanted = area ? normaliseArea(area) : "";
  if (!wanted || wanted === "london" || wanted === "central london") {
    return { ...CENTRAL_PATCH, label: "Central London", patchId: CENTRAL_PATCH.id };
  }

  const directPatch = NIGHT_PATCHES.find((patch) => (
    normaliseArea(patch.id) === wanted || normaliseArea(patch.label) === wanted
  ));
  if (directPatch) {
    return { label: directPatch.label, lat: directPatch.lat, lng: directPatch.lng, patchId: directPatch.id };
  }

  const circle = areaCircleForAsk("london", area ?? undefined);
  if (!circle) {
    const place = palPlaceInQuery(`near ${area}`);
    if (!place || normaliseArea(place.name) !== wanted) return null;
    return { label: place.name, lat: place.lat, lng: place.lng, patchId: null };
  }
  const patch = NIGHT_PATCHES.find((candidate) => normaliseArea(candidate.label) === normaliseArea(circle.label));
  return {
    label: patch?.label ?? circle.label,
    lat: patch?.lat ?? circle.lat,
    lng: patch?.lng ?? circle.lng,
    patchId: patch?.id ?? null,
  };
}

function londonDeskKindFilter(args: AskToolArgs, query: string): DeskKindFilter {
  const supplied = str(args.kindFilter);
  if ((DESK_KIND_FILTERS as readonly string[]).includes(supplied)) return supplied as DeskKindFilter;
  const text = query.toLocaleLowerCase();
  if (/\bco[-\s]?working\b|\bcoworking\b/.test(text)) return "coworking";
  if (/\bcaf(?:e|é)s?\b/.test(text)) return "cafe";
  if (/\blibrar(?:y|ies)\b/.test(text)) return "library";
  return "all";
}

export async function toolFindLondonDesk(
  args: AskToolArgs,
  ctx: AskToolContext,
): Promise<AskToolResult> {
  const area = str(args.area) || null;
  const kindFilter = londonDeskKindFilter(args, ctx.query);
  const cafes = kindFilter === "cafe";
  const resolved = cafes && !area ? null : londonDeskArea(area);
  if (!resolved) {
    return {
      ok: false,
      tool: "find_desk",
      data: { area, status: "ready", places: [] },
      provenance: [],
      cards: [],
      proposals: [],
      answerHint: cafes
        ? area ? `I can't check cafés in ${area}.` : "Where in London should I look for cafés?"
        : `I don't know an area called ${area}, so I haven't searched it. Try a named London area such as Shoreditch or Islington.`,
    };
  }
  const read = await loadLondonDeskPack();
  const finderQuery = resolved.patchId
    ? deskPatchQuery("", resolved.patchId)
    : new URLSearchParams({ mode: "desk" }).toString();
  const finderHref = `/near?${finderQuery}`;

  if (read.status === "failed") {
    return {
      ok: false,
      tool: "find_desk",
      data: { area, status: "unavailable", places: [] },
      provenance: [],
      cards: [],
      proposals: [],
      answerHint: cafes ? "I couldn't load cafés. Try again." : "I couldn't load places to work. Try again.",
      degraded: true,
    };
  }

  const now = new Date(ctx.now ?? Date.now());
  const ranked = rankDeskNearMe(resolved.lat, resolved.lng, read.venues, {
    now,
    timeZone: DESK_TIME_ZONE,
    observedAt: read.observedAt,
    kindFilter,
    maxAnswers: limitOf(args.limit, 5, 8),
  });

  if (ranked.cards.length === 0) {
    return {
      ok: true,
      tool: "find_desk",
      data: { area, areaLabel: resolved.label, status: "ready", scope: ranked.scope, places: [] },
      provenance: [WORK_SPOT_DIRECTORY],
      cards: [],
      proposals: [],
      answerHint: deskEmptyLine(kindFilter, resolved.label),
    };
  }

  const scope = ranked.scope === "widened" ? "widened" : "walkable";
  const hoursFresh = openingHoursAreFresh(read.observedAt, now.getTime());
  const cards: AskCard[] = ranked.cards.map((place: DeskCard) => {
    const amenityLines = place.verifiedWorkAccess.some((fact) => fact.topic === "wifi")
      ? place.amenityLines.filter((line) => line !== DESK_WIFI_UNKNOWN)
      : place.amenityLines;
    return {
      key: `desk:${place.id}`,
      venueId: "",
      title: place.name,
      place: place.address,
      note: "",
      price: null,
      provenance: WORK_SPOT_DIRECTORY,
      workSpot: {
        ...place,
        amenityLines,
        observedAt: read.observedAt,
        hoursFresh,
        finderHref,
        directionsHref: venueDirectionsUrl({ lat: place.lat, lng: place.lng }, null, { mode: "walking" }),
      },
    };
  });
  const wifiCaveat = /\bwi-?fi\b/i.test(ctx.query)
    && cards.some((card) => card.workSpot?.amenityLines.includes(DESK_WIFI_UNKNOWN))
    ? "We don't know if some of these have Wi-Fi. Check each one."
    : null;
  // The headline is a heading on /near. Here it opens a sentence, so it takes a full stop.
  const answerHint = [
    `${deskAnswerHeadline({ scope, patchLabel: resolved.label, kindFilter })}.`,
    ...(scope === "widened" ? [deskWidenCaption(kindFilter)] : []),
    ...(wifiCaveat ? [wifiCaveat] : []),
  ].join(" ");

  return {
    ok: true,
    tool: "find_desk",
    data: {
      area,
      areaLabel: resolved.label,
      status: "ready",
      scope,
      places: ranked.cards,
    },
    provenance: [WORK_SPOT_DIRECTORY],
    cards,
    proposals: [],
    answerHint,
  };
}
