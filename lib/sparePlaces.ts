// The words for a night with places to spare. Pure: every count comes from the caller.

import { displayHandle } from "@/lib/handleDisplay";
import { OPEN_CRAWL_CAPACITY_MAX, OPEN_CRAWL_CAPACITY_MIN } from "@/lib/openCrawl";
import type { OpenCrawlTag } from "@/lib/openCrawlTags";
import type { PlanState } from "@/lib/plan";
import { isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";

/** Only a night its host calls a quiz is a quiz. Everything else is a night. */
export function isQuizNight(night: { title: string; tags?: readonly OpenCrawlTag[] }): boolean {
  return Boolean(night.tags?.includes("quiz")) || /\bquiz\b/i.test(night.title);
}

export function hostTeamLabel(hostHandle: string, quiz: boolean): string {
  return `${displayHandle(hostHandle)}’s ${quiz ? "quiz team" : "night"}`;
}

export function placesForGuests(left: number, quiz: boolean): string {
  if (left < 1) return "No places left";
  if (left === 1) return quiz ? "One place for the quiz" : "One place left";
  return quiz ? `${left} places for the quiz` : `${left} places left`;
}

const WORDS = ["", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];

/** "Two places free". A plan can have up to nineteen, and past ten a figure reads better. */
export function shortTitle(places: number): string {
  const word = WORDS[places] ?? String(places);
  return `${word.charAt(0).toUpperCase()}${word.slice(1)} ${places === 1 ? "place" : "places"} free`;
}

export function placesCount(places: number): string {
  return places === 1 ? "1 place" : `${places} places`;
}

export function friendsLine(places: number, quiz: boolean): string {
  return quiz ? `We have ${placesCount(places)} for the quiz. Want to come?` : `We have ${places === 1 ? "a spare place" : `${places} spare places`}. Want to come?`;
}

/** How many places a host can offer: enough to make the smallest open night, and never past the most a crew holds. */
export function spareRange(going: number): { min: number; max: number } {
  return { min: Math.max(1, OPEN_CRAWL_CAPACITY_MIN - going), max: OPEN_CRAWL_CAPACITY_MAX - going };
}

/** The pubs people can still meet at, in the order of the night. */
export function meetableStops(state: Pick<PlanState, "stops">): PlanState["stops"] {
  return [...state.stops].sort((left, right) => left.position - right.position).filter((stop) => !isVerifiedClosedVenue(stop.venueId));
}

/** A night still to come, with an open pub and room for one more. */
export function canOfferPlaces(state: Pick<PlanState, "plan" | "stops" | "crew">, now: number): boolean {
  return ["draft", "ready"].includes(state.plan.status ?? "draft")
    && Date.parse(state.plan.startTime) > now && spareRange(state.crew.length).max > 0 && meetableStops(state).length > 0;
}

export function sparePlacesPath(planId: string): string {
  return `/plan/${planId}?spare=1`;
}

export function requestsTitle(waiting: number): string {
  if (waiting === 0) return "No new requests";
  const word = WORDS[waiting] ?? String(waiting);
  return `${word.charAt(0).toUpperCase()}${word.slice(1)} ${waiting === 1 ? "request" : "requests"}`;
}
