// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("@/components/plan/PlanRouteMiniMap", () => ({ default: () => null }));
import PlanRoute from "@/components/plan/PlanRoute";

const NOW = Date.parse("2026-07-12T19:00:00+01:00");
const TICKETMASTER_URL = "https://www.ticketmaster.co.uk/late-gig/event/1F005F";

function row(id: string, venueId: string, kind: string, source: { label: string; url: string }, confidence = "listed") {
  return {
    id,
    venueId,
    placeName: "The Test Tavern",
    kind,
    startsAt: "2026-07-12T20:00:00+01:00",
    title: `Row ${id}`,
    source,
    observedAt: "2026-07-12T12:00:00+01:00",
    confidence,
  };
}

const rows = [
  row("tm-gig", "venue-tm", "music", { label: "Ticketmaster", url: TICKETMASTER_URL }),
  row("ivy-quiz", "venue-ivy", "quiz", { label: "The Ivy House", url: "https://www.ivyhousenunhead.com/quiz" }),
  row("sport-fixture-fd-1", "venue-fd", "sport", { label: "football-data.org", url: "https://www.football-data.org/" }, "derived"),
  row("sport-fixture-of-1", "venue-of", "sport", { label: "OpenFootball", url: "https://github.com/openfootball/football.json" }, "derived"),
];

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) =>
    String(input).startsWith("/api/whats-on") ? Response.json({ rows }) : Response.json({}, { status: 503 })));
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
});

function stopText(name: string): HTMLLIElement {
  const stop = Array.from(host.querySelectorAll<HTMLLIElement>("ol > li")).find((li) => li.textContent?.includes(name));
  if (!stop) throw new Error(`no stop ${name}`);
  return stop;
}

it("credits only Ticketmaster and Football-Data on Plan stop events", async () => {
  await act(async () => root.render(<PlanRoute
    planId="00000000-0000-4000-8000-000000000086"
    startTime="2026-07-12T19:30:00+01:00"
    stops={[
      { venueId: "venue-tm", venueName: "Gig pub", position: 0 },
      { venueId: "venue-ivy", venueName: "Quiz pub", position: 1 },
      { venueId: "venue-fd", venueName: "Football pub", position: 2 },
      { venueId: "venue-of", venueName: "Fixture pub", position: 3 },
    ]}
  />));

  const gig = stopText("Gig pub");
  expect(gig.querySelector(".planRoute__event")).not.toBeNull();
  expect(gig.querySelector(`a[href="${TICKETMASTER_URL}"]`)?.textContent).toBe("via Ticketmaster");

  const quiz = stopText("Quiz pub");
  expect(quiz.querySelector(".planRoute__event")).not.toBeNull();
  expect(quiz.textContent).not.toContain("Ivy House");
  expect(quiz.querySelector('a[href*="ivyhouse"]')).toBeNull();

  const football = stopText("Football pub");
  expect(football.querySelector('a[href="https://www.football-data.org/"]')?.textContent)
    .toBe("Football data provided by the Football-Data.org API");

  const fixture = stopText("Fixture pub");
  expect(fixture.querySelector(".planRoute__event")).not.toBeNull();
  expect(fixture.textContent).not.toMatch(/OpenFootball|Football-Data/);
  expect(fixture.querySelector('a[href*="openfootball"]')).toBeNull();
});
