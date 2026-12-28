"use client";

import "@/components/drinks/drinkMenu.css";
import { useState } from "react";
import PubOpenings from "@/components/offers/PubOpenings";
import DrinkRatingAction from "@/components/ratings/DrinkRatingAction";
import { useDrinkRating } from "@/components/ratings/useDrinkRating";
import { clockTime } from "@/lib/ask/clockTime";
import { menuSearch } from "@/lib/ask/menuDiscovery";
import { menuBudget, menuLocation } from "@/lib/ask/menuMatching";
import { withoutNearReader } from "@/lib/ask/nearReader";
import { detectWhatsOnIntent } from "@/lib/concierge/whatsOn";
import { offerDays } from "@/lib/operatorOffers";
import type { PalAnswer, PalCard } from "@/lib/palChat";
import { currentAnswerPoint } from "@/lib/palChatClient";

export function PalDrinkRating({ card }: { card: PalCard }) {
  const drink = card.menuEvidence!;
  const rating = useDrinkRating(drink.itemId, card.venueId);
  return <DrinkRatingAction drinkName={drink.itemName} rating={rating} />;
}

const counts = ["", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];

export function PalOpenings({ query, answer }: { query: string; answer: PalAnswer }) {
  const [now] = useState(Date.now);
  if (!answer.toolsUsed?.includes("whats_on")) return null;
  const space = menuSearch(query)?.kind;
  if (space !== "room" && space !== "table") return null;
  const nearReader = currentAnswerPoint(answer);
  if (withoutNearReader(query) !== null && !nearReader) return <p>Name an area to check openings again.</p>;
  const place = menuLocation({ query, nearReader });
  const days = offerDays(now);
  const weekday = detectWhatsOnIntent("deals " + query)?.weekday;
  const date = query.match(/\b\d{4}-\d{2}-\d{2}\b/)?.[0] ?? (weekday !== undefined
    ? days.find(key => new Date(key).getUTCDay() === weekday) : days[/\btomorrow\b/i.test(query) ? 1 : 0]);
  const size = query.match(/\b(?:for|group of|party of)\s+(\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b(?!:|\s*(?:am|pm)\b)|\b(\d+)\s+(?:of us|people|guests)\b/i);
  const token = (size?.[1] ?? size?.[2])?.toLowerCase();
  const seats = token ? Number(token) || counts.indexOf(token) : null;
  if (/\bnow\b/i.test(query)) return <p>Pubs report future start times. Ask for a later time or check with the pub now.</p>;
  const time = clockTime(query, now) ?? clockTime(query.replace(/\b(\d{1,2}(?::\d\d)?\s*(?:am|pm)|\d{1,2}:\d\d)\b/i, "at $1"), now);
  if (!date || !days.includes(date) || (!time && /\bat \d|\d\s*(?:am|pm)\b/i.test(query)) ||
      (seats !== null && seats < 1) || /\b(?:next week|weekend|yesterday|no deposit|no minimum|without a deposit)\b/i.test(query)) {
    return <p>Choose a day in the next week, a time and a group size to check. Ask the pub about conditions.</p>;
  }
  const limit = menuBudget(query);
  return <PubOpenings date={date} time={time ?? ""} seats={seats} space={space}
    matches={slot => place.matches(slot, slot.area, slot.town) && (limit === null || (slot.fee !== null && slot.fee <= limit))} />;
}
