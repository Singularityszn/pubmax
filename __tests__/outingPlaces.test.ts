import { expect, it } from "vitest";
import { overlapGroupPrefs } from "@/lib/groupPrefs";
import { searchDiary, collectPlaces, findDishes, meetingChoices, nightSuggestion, savedPubVote } from "@/lib/outingPlaces";

const a = { venueId: "venue-a", venueName: "The Lamb", note: "Private" };
const b = { ...a, venueId: "venue-b" };
const d = { ...a, id: "d1", visitedOn: "2026-12-02", review: "Private" };

it("joins visits by pub identity and keeps unresolved saves separate", () => {
  const diary = collectPlaces([a, b], [d, { ...d, id: "d2" }, d], [{ ...b, place: 1 }], [
    { ...a, venueId: "", id: "paste1", status: "open" },
  ]);
  expect(diary.pending).toEqual(["paste1"]);
  expect(diary.places).toHaveLength(2);
  expect(diary.places[0]?.visits).toHaveLength(2);
  expect(diary.places[1]?.rank).toBe(1);
  expect(JSON.stringify(diary)).not.toContain("Private");
  expect(savedPubVote(diary.places, new Set([a.venueId]), [a.venueId, b.venueId])).toBeNull();
  expect(savedPubVote(diary.places, new Set([a.venueId, b.venueId]), [a.venueId, b.venueId])).toEqual([a.venueId, b.venueId]);
});

it("keeps a dish on the restaurant visit when two places have the same name", () => {
  const meal = { ...d, venueId: "restaurant-a", dish: "Pasta", tags: ["Fresh herbs"] };
  expect(findDishes([meal], "herbs", a.venueId)).toEqual([]);
  expect(findDishes([meal], "PASTA", meal.venueId)).toEqual([meal]);
});

const constraints = overlapGroupPrefs([]).hardConstraints;
const known = { id: "venue-a", name: "The Lamb", open: true, stepFree: true, journeys: [5, 25], source: "route" as const };
const fair = { ...known, id: "venue-b", journeys: [14, 17], source: "walk-estimate" as const };
const history = { kind: "read" as const, venueIds: new Set(["venue-a"]) };

it("prefers the shortest worst trip and requires evidence for hard constraints", () => {
  const picks = meetingChoices([known, fair], constraints, history, 2);
  expect(picks[0]).toEqual({ id: fair.id, longestMinutes: 17, source: "walk-estimate", familiar: false });
  expect(picks[1]?.familiar).toBe(true);
  expect(meetingChoices([{ ...known, stepFree: undefined }], { ...constraints, accessibilityRequired: true }, history, 2)).toEqual([]);
  expect(meetingChoices([{ ...known, journeys: [3] }], constraints, history, 2)).toEqual([]);
  expect(meetingChoices([known], constraints, { kind: "off" }, 2)[0]?.familiar).toBe(false);
});

it("suppresses hidden, muted, stale or repeated events even when the place is saved", () => {
  const event = { id: "quiz", venueId: "venue-a", host: "sam", startsAt: 101, visible: true, confirmed: true };
  const input = { enabled: true, saved: new Set(["venue-a"]), muted: new Set<string>(), seen: new Set<string>() };
  expect(nightSuggestion([event], input, 100)).toEqual({ id: "quiz", reason: "saved-place" });
  expect(nightSuggestion([event], { ...input, enabled: false }, 100)).toBeNull();
  expect(nightSuggestion([event], { ...input, muted: new Set(["sam"]) }, 100)).toBeNull();
  expect(nightSuggestion([event], { ...input, seen: new Set(["quiz"]) }, 100)).toBeNull();
  expect(nightSuggestion([{ ...event, visible: false }], input, 100)).toBeNull();
  expect(nightSuggestion([event], input, 102)).toBeNull();
});

it("finds only the matching visit by dish or private tag, without treating a drink as a dish", () => {
  const visits = [
    { ...d, review: "private\nDish: Corn pie #veggie", usualDrink: "Lager" },
    { ...d, id: "d2", visitedOn: "2026-12-03", review: "Dish: Soup #lunch" },
  ];
  expect(searchDiary(visits, "pie")).toEqual([visits[0]]);
  expect(searchDiary(visits, "#lunch")).toEqual([visits[1]]);
  expect(searchDiary(visits, "Lager")).toEqual([]);
  expect(searchDiary([{ ...d, review: "Dish: \nprivate text" }], "private")).toEqual([]);
});

it("uses the current date and drops a muted venue even if the host changes", () => {
  const event = { id: "quiz", venueId: "venue-a", host: "sam", startsAt: 101, visible: true, confirmed: true };
  const prefs = { enabled: true, saved: new Set(["venue-a"]), muted: new Set(["venue-a"]), seen: new Set<string>() };
  expect(nightSuggestion([event], prefs, 100)).toBeNull();
  expect(nightSuggestion([{ ...event, startsAt: 102 }], { ...prefs, muted: new Set() }, 101)?.id).toBe("quiz");
});

it("uses permitted taste only after the longest journey and all hard constraints", () => {
  const options = [
    { ...known, id: "neutral", withinBudget: true },
    { ...known, id: "liked", withinBudget: true, preference: 3 },
    { ...known, id: "unknown", preference: 5 },
  ];
  const needs = { ...constraints, budgetBand: "under6" as const };
  expect(meetingChoices(options, needs, { kind: "off" }, 2).map((row) => row.id)).toEqual(["neutral", "liked"]);
  expect(meetingChoices(options, needs, history, 2).map((row) => row.id)).toEqual(["liked", "neutral"]);
});
