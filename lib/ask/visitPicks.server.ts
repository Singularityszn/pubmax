import "server-only";
import { QUIET_TERMS, SEAT_TERMS } from "@/lib/concierge/quietTerms";
import { QUIET_NOT_CHECKED } from "@/lib/concierge/rank";
import { londonDayKey } from "@/lib/londonHour";
import { NOISE_LABELS } from "@/lib/noiseNote";
import { visitReportsStore } from "@/lib/visitReportsStore";
import type { AskCard } from "./types";

const SEATS = { plenty: "plenty of seats", tight: "seats were tight", standing: "standing only" };

async function visitScore(card: AskCard, quiet: boolean, seats: boolean, since: string, today: string) {
  const read = await visitReportsStore().readForVenue(card.venueId);
  if (read.status !== "ready") return null;
  const report = read.reports.slice(0, 2).find((r) => r.visitedAt >= since && r.visitedAt <= today
    && ((quiet && r.noise) || (seats && r.seating)));
  if (!report) return { card, score: 0 };
  const noise = quiet && report.noise ? (report.noise === "easy-to-talk" ? 1 : -1) : 0;
  const room = seats && report.seating ? (report.seating === "plenty" ? 1 : -1) : 0;
  const facts = [noise && report.noise && NOISE_LABELS[report.noise], room && report.seating && SEATS[report.seating]].filter(Boolean);
  const note = card.note.split(" · ").filter((part) => !noise || part !== QUIET_NOT_CHECKED);
  return { card: { ...card, note: [`Visit on ${report.visitedAt}: ${facts.join(", ")}`, ...note].join(" · ") }, score: noise + room };
}

// Only re-order the shortlist. A past visit never confirms a seat or a quiet room now.
export async function visitPicks(cards: AskCard[], query: string, now = Date.now()) {
  const quiet = QUIET_TERMS.test(query);
  const seats = SEAT_TERMS.test(query);
  if (!cards.length || (!quiet && !seats)) return cards;
  const since = londonDayKey(now - 30 * 86_400_000);
  const today = londonDayKey(now);
  const picks = await Promise.all(cards.map((card) => visitScore(card, quiet, seats, since, today).catch(() => null)));
  if (picks.some((pick) => !pick)) return cards;
  return picks.filter((pick) => pick !== null).sort((a, b) => b.score - a.score).map(({ card }) => card);
}
