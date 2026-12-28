import { detectOfferArea } from "@/lib/concierge/whatsOn";
import { haversineKm } from "@/lib/haversine";
import { palPlaceInQuery } from "@/lib/palPlaces";
import type { AskToolContext } from "./toolContract";
import type { AskCard, AskResponseBody } from "./types";

type Point = { lat: number; lng: number };

export function menuLocation(ctx: Pick<AskToolContext, "query" | "nearReader">) {
  const text = ctx.query.replace(/\bwalk[ -]?ins?\b/gi, "").replace(/\bin (?:a )?(?:cans?|bottles?)\b/gi, "");
  const area = detectOfferArea(text);
  const namedPlace = palPlaceInQuery(text);
  const centre = ctx.nearReader ?? namedPlace;
  const matches = (point: Point, ...names: string[]) => {
    if (centre) return haversineKm([centre.lng, centre.lat], [point.lng, point.lat]) <= 1.5;
    const target = area ?? "London";
    return names.some((name) => name.toLowerCase() === target.toLowerCase());
  };
  return { matches, label: ctx.nearReader ? "near you" : namedPlace ? `near ${namedPlace.name}` : `in ${area ?? "London"}` };
}

export function menuBudget(query: string) {
  const match = query.match(/\b(under|below|less than|up to|max(?:imum)?)\s*(?:£\s*(\d+(?:\.\d{1,2})?)|(\d+(?:\.\d{1,2})?)\s*(?:quid|pounds?))\b/i);
  if (!match) return null;
  return Math.round(Number(match[2] ?? match[3]) * 100) - (/under|below|less/i.test(match[1]!) ? 1 : 0);
}

export function menuAnswer(tool: "venue_drinks" | "whats_on", message: string, cards: AskCard[] = [], degraded = false): AskResponseBody {
  return { answer: message, cards, proposals: [], sources: cards.flatMap(c => c.provenance ? [c.provenance] : []),
    status: degraded ? "degraded" : "ready", toolsUsed: [tool] };
}
