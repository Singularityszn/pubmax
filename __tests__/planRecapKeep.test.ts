// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from "vitest";

import type { NightWords } from "@/lib/recapNightWords";

const server = vi.hoisted(() => ({ holds: null as object | null, sent: [] as { recap: { title: string }; onlyIfAbsent: true }[] }));
vi.mock("@/lib/authedFetch", () => ({
  authedActionJson: async (_url: string, init: RequestInit) => {
    server.sent.push(JSON.parse(String(init.body)));
    return { response: new Response(null, { status: 200 }), body: { existing: true, kept: { memoryId: "memory", storyId: null, words: server.holds, draft: null } } };
  },
}));
vi.mock("@/lib/planSessionCapability", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/planSessionCapability")>(),
  readPlanCapabilitySnapshot: () => "seat|0|host",
  parsePlanCapabilitySnapshot: () => ({ token: "seat", role: "host" }),
}));

import type { PlanCompletionDTO } from "@/lib/plan";
import { pendingPlanRecapFromCompletion, readPendingPlanRecap, writePendingPlanRecap } from "@/lib/planRecap";
import { deviceWords, keepNight } from "@/lib/planRecapKeep.client";
import { firstWordChoices, wordsLeftOut, wordsOf } from "@/lib/recapNightWords";

const blank = pendingPlanRecapFromCompletion({
  id: "completion", planId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", ending: "get_home", completedAt: "2026-12-19T23:00:00Z", routeRevision: 1,
  routeSnapshot: [{ position: 0, venueId: "venue-one", venueName: "The Ship" }],
} as PlanCompletionDTO, "Saturday");
const none = wordsOf(blank);
const note = (caption: string): NightWords => wordsOf({ ...blank, stops: [{ ...blank.stops[0]!, caption }] });
const from = (choices: { from: string }[]) => choices.map((choice) => choice.from);

beforeEach(() => { localStorage.clear(); server.sent = []; server.holds = null; });

it("asks before a first save whenever the device holds words that the account does not", () => {
  expect(from(firstWordChoices(blank, null, null))).toEqual(["plan"]);
  expect(from(firstWordChoices(blank, null, none))).toEqual(["plan"]);
  expect(from(firstWordChoices(blank, note("early"), note("early ")))).toEqual(["account"]);
  expect(from(firstWordChoices(blank, null, note("typed signed out")))).toEqual(["device", "plan"]);
  expect(from(firstWordChoices(blank, note("early"), note("last words")))).toEqual(["account", "device"]);
});

it("names every set of words that a kept Memory does not hold", () => {
  expect(wordsLeftOut(blank, note("early"), note("early"), none)).toEqual([]);
  expect(from(wordsLeftOut(blank, none, note("early"), note("last words")))).toEqual(["account", "device"]);
  expect(from(wordsLeftOut(blank, null, null, null))).toEqual(["plan"]);
});

it("clears the device copy only when the Memory holds the same words", async () => {
  writePendingPlanRecap({ ...blank, stops: [{ ...blank.stops[0]!, caption: "last words" }] });
  server.holds = none;
  await keepNight(blank, none, new AbortController().signal);
  expect(deviceWords(blank)).toEqual(note("last words"));

  server.holds = note("last words");
  await keepNight(blank, note("last words"), new AbortController().signal);
  expect(readPendingPlanRecap(blank.planId)).toBeNull();
});
