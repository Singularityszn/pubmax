// The words for a night with places to spare. Pure: every count comes from the caller.

import { displayHandle } from "@/lib/handleDisplay";
import type { OpenCrawlTag } from "@/lib/openCrawlTags";

/** Only a night its host calls a quiz is a quiz. Everything else is a night. */
export function isQuizNight(night: { title: string; tags?: readonly OpenCrawlTag[] }): boolean {
  return Boolean(night.tags?.includes("quiz")) || /\bquiz\b/i.test(night.title);
}

export function hostTeamLabel(hostHandle: string, quiz: boolean): string {
  return `${displayHandle(hostHandle)}’s ${quiz ? "quiz team" : "night"}`;
}

export function placesForGuests(left: number, quiz: boolean): string {
  if (left < 1) return "No places left";
  if (left === 1) return quiz ? "One quiz spot left" : "One place left";
  return quiz ? `${left} places for the quiz` : `${left} places left`;
}
