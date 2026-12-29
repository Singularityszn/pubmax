import "server-only";
import { clockTime } from "./clockTime";
import { offerDays, offerTimeLabel, slotsForVisit } from "@/lib/operatorOffers";
import { publishedOffers } from "@/lib/publishedOffers";
import { askedDays, whenPhrase, type WhatsOnQuery } from "@/lib/concierge/whatsOn";
import { isBeforeNightServiceEnd } from "@/lib/nightServiceDay";
import { NIGHT_SERVICE_END_HOUR } from "@/lib/nightServiceHours";
import type { AskToolContext, AskToolResult } from "./toolContract";

export function offerWindow(asked: WhatsOnQuery | null, time: string | null, now: number) {
  const days = offerDays(now);
  // The small hours of tonight fall on the next calendar date.
  if (time && Number(time.slice(0, 2)) < NIGHT_SERVICE_END_HOUR && !isBeforeNightServiceEnd(new Date(now))
    && (!asked?.window || asked.window === "tonight")) {
    return { dates: days.slice(1, 2), scope: "tonight" };
  }
  if (!asked?.window) {
    return time ? { dates: days.slice(0, 1), scope: "today" }
      : { dates: days, scope: "over the next seven days" };
  }
  const requested = askedDays(asked, now);
  return { dates: days.filter(day => requested.includes(day)), scope: whenPhrase(asked, now).trim() };
}

export function timedOffers(query: string, detected: WhatsOnQuery, ctx: AskToolContext): AskToolResult | null {
  if (detected.kind !== "deal" || ctx.cityId !== "london") return null;
  const now = ctx.now ?? Date.now();
  const time = clockTime(query, now);
  if (!time) return null;
  const { dates, scope } = offerWindow(detected, time, now);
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
  const when = `in ${detected.area ?? "London"} at ${time} ${scope}`;
  return {
    ok: true, tool: "whats_on", cards, proposals: [], provenance: cards.map((card) => card.provenance),
    data: { date: dates.length === 1 ? dates[0] : null, dates, time, area: detected.area },
    answerHint: cards.length ? `Listed offers ${when}. Check which drinks qualify.` : `I couldn't confirm any timed offers ${when}.`,
  };
}
