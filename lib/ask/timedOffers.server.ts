import "server-only";
import { clockTime } from "./clockTime";
import { offerDays, offerTimeLabel, slotsForVisit } from "@/lib/operatorOffers";
import { publishedOffers } from "@/lib/publishedOffers";
import { askedDays, type WhatsOnQuery } from "@/lib/concierge/whatsOn";
import type { AskToolContext, AskToolResult } from "./toolContract";

export function timedOffers(query: string, detected: WhatsOnQuery, ctx: AskToolContext): AskToolResult | null {
  if (detected.kind !== "deal" || ctx.cityId !== "london") return null;
  const now = ctx.now ?? Date.now();
  const time = clockTime(query, now);
  if (!time) return null;
  const days = offerDays(now);
  const date = detected.weekday !== undefined ? days.find((day) => new Date(day).getUTCDay() === detected.weekday)
    : /\btomorrow\b/i.test(query) ? days[1] : days[0];
  const weekend = detected.window === "weekend" || detected.window === "next weekend" ? detected.window : null;
  const dates = weekend ? days.filter((day) => askedDays(detected, now).includes(day)) : date ? [date] : [];
  const area = detected.area?.toLowerCase();
  const pubs = publishedOffers.filter((pub) => pub.town === "London" && !ctx.excludeVenueIds?.has(pub.venueId)
    && (!area || area === "london" || pub.area.toLowerCase() === area));
  const slots = dates.flatMap((day) => pubs.flatMap((pub) => slotsForVisit(pub, day, time, now)))
    .sort((a, b) => a.endsAt - b.endsAt || a.pub.name.localeCompare(b.pub.name));
  const cards = slots.slice(0, 4).map((slot) => ({
    key: `${slot.pub.venueId}:${slot.startsAt}:${slot.dealId ?? slot.title}`, venueId: slot.pub.venueId,
    title: slot.pub.name, place: slot.pub.area, price: null,
    note: [slot.title, offerTimeLabel(slot, now), slot.terms].filter(Boolean).join(" · "),
    provenance: { kind: "whats-on" as const, label: slot.pub.name, url: slot.source },
  }));
  const when = `in ${detected.area ?? "London"} at ${time} ${weekend === "weekend" ? "this weekend" : weekend ?? `on ${date}`}`;
  return {
    ok: true, tool: "whats_on", cards, proposals: [], provenance: cards.map((card) => card.provenance),
    data: { date: weekend ? null : date, dates, time, area: detected.area },
    answerHint: cards.length ? `Listed offers ${when}. Check which drinks qualify.` : `I couldn't confirm any timed offers ${when}.`,
  };
}
