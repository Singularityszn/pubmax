import "server-only";
import { londonMsSinceMidnight } from "@/lib/londonHour";
import { offerDays, offerTimeLabel, slotsForVisit } from "@/lib/operatorOffers";
import { publishedOffers } from "@/lib/publishedOffers";
import type { WhatsOnQuery } from "@/lib/concierge/whatsOn";
import type { AskToolContext, AskToolResult } from "./toolContract";

export function clockTime(query: string, now: number) {
  if (/\bnow\b/i.test(query)) {
    const minutes = Math.floor(londonMsSinceMidnight(new Date(now)) / 60000);
    return [Math.floor(minutes / 60), minutes % 60].map((n) => String(n).padStart(2, "0")).join(":");
  }
  const match = query.match(/\bat\s+(\d{1,2})(?::([0-5]\d))?\s*(am|pm)?\b/i);
  if (!match || (!match[2] && !match[3])) return null;
  const hour = Number(match[1]);
  if (match[3] ? hour < 1 || hour > 12 : hour > 23) return null;
  const h = match[3] ? hour % 12 + (match[3].toLowerCase() === "pm" ? 12 : 0) : hour;
  return `${String(h).padStart(2, "0")}:${match[2] ?? "00"}`;
}

export function timedOffers(query: string, detected: WhatsOnQuery, ctx: AskToolContext): AskToolResult | null {
  if (detected.kind !== "deal" || ctx.cityId !== "london") return null;
  const now = ctx.now ?? Date.now();
  const time = clockTime(query, now);
  if (!time) return null;
  const days = offerDays(now);
  const date = detected.weekday !== undefined ? days.find((day) => new Date(day).getUTCDay() === detected.weekday)
    : /\btomorrow\b/i.test(query) ? days[1] : days[0];
  const area = detected.area?.toLowerCase();
  const pubs = publishedOffers.filter((pub) => pub.town === "London" && !ctx.excludeVenueIds?.has(pub.venueId)
    && (!area || area === "london" || pub.area.toLowerCase() === area));
  const slots = date ? pubs.flatMap((pub) => slotsForVisit(pub, date, time, now))
    .sort((a, b) => a.endsAt - b.endsAt || a.pub.name.localeCompare(b.pub.name)) : [];
  const cards = slots.slice(0, 4).map((slot) => ({
    key: `${slot.pub.venueId}:${slot.startsAt}:${slot.dealId ?? slot.title}`, venueId: slot.pub.venueId,
    title: slot.pub.name, place: slot.pub.area, price: null,
    note: [slot.title, offerTimeLabel(slot, now), slot.terms].filter(Boolean).join(" · "),
    provenance: { kind: "whats-on" as const, label: slot.pub.name, url: slot.source },
  }));
  const when = `in ${detected.area ?? "London"} at ${time} on ${date}`;
  return {
    ok: true, tool: "whats_on", cards, proposals: [], provenance: cards.map((card) => card.provenance),
    data: { date, time, area: detected.area },
    answerHint: cards.length ? `Listed offers ${when}. Check which drinks qualify.` : `I couldn't confirm any timed offers ${when}.`,
  };
}
