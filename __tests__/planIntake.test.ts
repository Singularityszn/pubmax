import { afterEach, describe, expect, it } from "vitest";
import { memoryStorage } from "@/__tests__/helpers/memoryStorage";

import {
  PLAN_INTAKE_STEPS,
  PLAN_INTAKE_STORAGE_KEY,
  buildPlanGenerationIntakeBody,
  createPlanIntakeDraft,
  defaultLondonStartInput,
  nextLondonOccurrenceIso,
  planIntakeHandoff,
  planIntakeNightContextPatch,
  readPlanIntakeDraft,
  reopenPlanIntakeStep,
  resolveFutureLondonStartIso,
  settlePlanIntakeStep,
  tonightLondonStartInput,
  writePlanIntakeDraft,
  type PlanIntakeDraft,
  type PlanIntakeStep,
} from "@/lib/planIntake";
import type { NightContext } from "@/lib/nightPlanning";
import { palPlanStartInput, planDayChoices, planStartFromWords, planStartLabel } from "@/lib/planWhen";

const NOW = Date.parse("2026-07-20T12:00:00.000Z");

function answeredDraft(): PlanIntakeDraft {
  return {
    ...createPlanIntakeDraft(),
    currentStep: "accessibility",
    settledSteps: [...PLAN_INTAKE_STEPS],
    skippedSteps: [],
    completed: true,
    answers: {
      area: "london-bridge",
      timeWindow: "after-work",
      exactStartIso: "2026-07-20T16:30:00.000Z",
      groupSize: 5,
      budget: "value",
      budgetLimitPence: 2500,
      accessibilityNeeds: ["step-free", "accessible-toilet"],
    },
  };
}

describe("bounded Plan intake persistence", () => {
  it("round-trips a canonical partial flow in a bounded envelope", () => {
    const storage = memoryStorage();
    const draft = settlePlanIntakeStep({
      ...createPlanIntakeDraft(),
      answers: { ...createPlanIntakeDraft().answers, area: "clapham" },
    });
    expect(writePlanIntakeDraft(draft, storage, NOW)).toBe(true);
    const raw = storage.getItem(PLAN_INTAKE_STORAGE_KEY);
    expect(raw).toContain('"storageVersion":1');
    expect(raw).toContain('"expiresAt":"2026-07-21T12:00:00.000Z"');
    expect(readPlanIntakeDraft(storage, NOW)).toEqual(draft);
  });
});

describe("Europe/London exact time", () => {

  it("uses the correct London offset across both DST transitions", () => {
    expect(nextLondonOccurrenceIso("after-work", new Date("2026-03-28T23:30:00.000Z")))
      .toBe("2026-03-29T16:30:00.000Z");
    expect(nextLondonOccurrenceIso("after-work", new Date("2026-10-24T23:30:00.000Z")))
      .toBe("2026-10-25T17:30:00.000Z");
  });
});

describe("a start time sent from Pub Pal", () => {
  const now = new Date("2026-12-25T17:00:00Z");

  it("uses the London calendar day and the requested clock time", () => {
    expect(palPlanStartInput("Plan a pub crawl with 3 pubs in Shoreditch tomorrow at 8pm", now)).toBe("2026-12-26T20:00");
    expect(palPlanStartInput("Camden tonight from 7:15 pm", now)).toBe("2026-12-25T19:15");
    expect(palPlanStartInput("tomorrow night at 8pm", now)).toBe("2026-12-26T20:00");
    expect(palPlanStartInput("7.10pm tomorrow", now)).toBe("2026-12-26T19:10");
    expect(palPlanStartInput("Tomorrow at 8:00 p.m. under £5.20", now)).toBe("2026-12-26T20:00");
    expect(palPlanStartInput("Tomorrow at 09:00", now)).toBe("2026-12-26T09:00");
    expect(palPlanStartInput("Start at 20:30 tomorrow", new Date("2026-06-30T23:10:00Z"))).toBe("2026-07-02T20:30");
    expect(palPlanStartInput("Tomorrow at 12 pm", new Date("2026-12-31T22:00:00Z"))).toBe("2027-01-01T12:00");
  });

  it("leaves unclear, unrelated, invalid and past times alone", () => {
    for (const words of [
      "tomorrow at 8", "at 8pm", "tonight at 4pm", "tomorrow at 13pm", "tomorrow at 24:00",
      "tomorrow at 7:30", "tomorrow at 8:00 in the evening",
      "3 pubs in Shoreditch, wrapping up tomorrow at 10pm", "wrap up the crawl tomorrow at 10pm", "tonight, 11pm finish",
      "7-9pm tomorrow", "tomorrow at 7pm to 9", "tomorrow at 7:00pm or 9pm", "tomorrow at 19:80",
    ]) expect(palPlanStartInput(words, now), words).toBeNull();
    expect(palPlanStartInput("tomorrow at 01:30", new Date("2026-03-28T14:00:00Z"))).toBeNull();
  });
});

describe("the night that a description names", () => {
  const originalTz = process.env.TZ;
  afterEach(() => {
    if (originalTz === undefined) delete process.env.TZ;
    else process.env.TZ = originalTz;
  });
  const friday = "2027-01-01T16:40:00Z";
  const saturday = "2027-01-02T10:00:00Z";

  const saturdayLate = "2027-01-02T23:40:00Z";

  // One table. Null leaves the start on screen alone: saying nothing is right, and a wrong day is not.
  it.each<[string, string, string | null]>([
    [friday, "Tomorrow night in Clapham for 4", "2027-01-02T19:00"],
    [friday, "Saturday in Soho", "2027-01-02T19:00"],
    [friday, "this weekend, 3 pubs", "2027-01-02T19:00"],
    [friday, "next Friday in Soho", "2027-01-08T19:00"],
    [friday, "next weekend", "2027-01-09T19:00"],
    [friday, "day after tomorrow", "2027-01-03T19:00"],
    [friday, "Saturday afternoon in Camden", "2027-01-02T14:00"],
    [friday, "Thursday after work", "2027-01-07T17:30"],
    [friday, "Saturday at 8pm in Soho", "2027-01-02T20:00"],
    [friday, "Friday in Soho", "2027-01-01T17:00"],
    [friday, "Sunday roast pub tonight", "2027-01-01T17:00"],
    [friday, "Clapham tonight for 4, under £45 each, wine with friends", "2027-01-01T17:00"],
    [friday, "birthday drinks in Leeds on Saturday for 12 people", "2027-01-02T19:00"],
    [friday, "Plan a pub crawl with 3 pubs in Shoreditch tomorrow at 8pm", "2027-01-02T20:00"],
    [friday, "Soho on Saturday night please", "2027-01-02T19:00"],
    [friday, "one pub in E8 tomorrow, not pricey", "2027-01-02T19:00"],
    // Ordinary wording. People, a budget or a place beside the day is not doubt.
    [friday, "let's go out Friday", "2027-01-01T17:00"],
    [saturday, "let's go out Friday", "2027-01-08T19:00"],
    [saturday, "let's go out Friday at 8pm", "2027-01-08T20:00"],
    [friday, "we're going out Saturday", "2027-01-02T19:00"],
    [saturday, "pints Friday", "2027-01-08T19:00"],
    [friday, "drinks with Sam Saturday", "2027-01-02T19:00"],
    [saturday, "8pm on Friday in Camden", "2027-01-08T20:00"],
    [saturday, "Friday 8pm Camden for 6", "2027-01-08T20:00"],
    [friday, "meet at 7 on Saturday", "2027-01-02T19:00"],
    [friday, "meet at 8 on Saturday", "2027-01-02T20:00"],
    [friday, "Soho tomorrow, 4 of us", "2027-01-02T19:00"],
    [friday, "birthday Saturday night under £30", "2027-01-02T19:00"],
    [friday, "pub crawl in Leeds this Saturday", "2027-01-02T19:00"],
    [friday, "out tomorrow with work", "2027-01-02T19:00"],
    [saturday, "4 of us Friday", "2027-01-08T19:00"],
    [saturday, "a few pints with two mates Friday", "2027-01-08T19:00"],
    [saturday, "cheap pints near Bank Thursday after work", "2027-01-07T17:30"],
    ...["Friday near Seven Dials", "Friday near Seven Sisters", "Friday in zone 1", "Friday but cheap", "a cheap one on Friday", "not too pricey on Friday",
      "Friday night not too late", "Friday for my 30th", "maybe Friday"].map((words): [string, string, string] => [saturday, words, "2027-01-08T19:00"]),
    // "tonight" before and after midnight is the same night. "tomorrow" is the next date.
    ["2027-01-01T23:40:00Z", "tonight in Soho", "2027-01-02T00:00"],
    ["2027-01-02T00:30:00Z", "tonight", "2027-01-02T00:45"],
    ["2027-01-02T05:30:00Z", "tonight", "2027-01-02T18:00"],
    ["2027-01-01T23:40:00Z", "tomorrow in Soho", "2027-01-02T19:00"],
    ["2027-01-02T00:20:00Z", "tomorrow in Soho", "2027-01-03T19:00"],
    ["2027-01-02T00:20:00Z", "Saturday in Soho", "2027-01-02T19:00"],
    // Half past midnight in London on 1 July, while UTC is still on 30 June.
    ["2026-06-30T23:30:00Z", "tomorrow", "2026-07-02T19:00"],
    // Saturday at ten in the morning.
    [saturday, "tomorrow", "2027-01-03T19:00"],
    [saturday, "Saturday", "2027-01-02T18:00"],
    [saturday, "this weekend", "2027-01-02T18:00"],
    [saturday, "next Friday", "2027-01-08T19:00"],
    [saturday, "next Sat night", "2027-01-09T19:00"],
    [saturday, "Saturday at 8pm", "2027-01-02T20:00"],
    [saturday, "Sat 8pm in Soho", "2027-01-02T20:00"],
    [saturday, "Saturday afternoon", "2027-01-02T14:00"],
    [saturday, "Saturday lunch in Soho", "2027-01-02T14:00"],
    [saturday, "this afternoon in Soho", "2027-01-02T14:00"],
    [saturday, "tomorrow at noon", "2027-01-03T12:00"],
    [saturday, "tomorrow for 4 people", "2027-01-03T19:00"],
    // Late on Saturday the weekend still has Sunday.
    [saturdayLate, "this weekend", "2027-01-03T19:00"],
    // The time has gone today, and another week would be a guess.
    [friday, "Friday at 3pm", null],
    ["2027-01-02T15:00:00Z", "Saturday lunch", null],
    [saturdayLate, "Saturday in Soho", null],
    // No coming day.
    ...["Clapham for 4", "like last Friday", "a beer garden in the sun", "sat outside in Soho"].map((words): [string, string, null] => [friday, words, null]),
    ...[
      "Sunday at 1", "Sunday 1-5", "Sunday at one", "Sunday at half 7", "tomorrow at 8", "tomorrow 3pm to 6pm", "tomorrow morning", "tomorrow, home by 11",
      "Friday 15 January", "Friday 15 of January", "8pm Friday 15 January", "Friday January 15", "Friday the 15th", "Friday 15/1", "Friday 15.1.27",
      "Friday 2027-01-15", "Friday, 15 January", "Friday in February", "Friday in May", "Easter Sunday", "Good Friday", "Christmas Eve, Friday",
      "Friday after next", "weekend after next", "Friday next week", "a week on Friday", "Friday in 2 weeks", "Saturday in a fortnight", "the following Friday",
      "can't do Friday", "I can’t make Saturday", "anything but Friday", "any day except Friday", "not Friday or Saturday", "Not tonight, Friday in Soho",
      "can't do Friday at 8pm", "Friday or Saturday", "Fri-Sun", "Fri or Sat", "first Friday in Soho", "Friday if I can",
      "cancel Friday", "none of us can do Friday", "yesterday was Friday", "Friday is out", "any Friday", "from Friday", "Friday when I'm back",
      "Pancake Tuesday", "Mother's Day Sunday", "Friday the fifteenth", "nothing on Friday", "Friday's pub again", "Friday, not this one but the next",
      "forget Friday", "without Friday", "excluding Friday", "ruling out Friday", "anything other than Friday", "Friday? no", "previous Friday",
      "Friday just gone", "next next Friday", "Saturday next", "Valentine's weekend", "St Patrick's weekend", "Remembrance Sunday",
      "Notting Hill Carnival Sunday", "Sheffield Wednesday fans pub",
    ].map((words): [string, string, null] => [saturday, words, null]),
  ])("at %s, %s", (now, words, start) => {
    for (const zone of ["Europe/London", "America/Los_Angeles", "Pacific/Auckland"]) {
      process.env.TZ = zone;
      expect(planStartFromWords(words, new Date(now)), zone).toBe(start);
    }
  });
});

describe("the composer's default First pint", () => {
  const originalTz = process.env.TZ;
  afterEach(() => {
    // Assigning undefined would store the string "undefined", not unset TZ.
    if (originalTz === undefined) delete process.env.TZ;
    else process.env.TZ = originalTz;
  });

  it("is London wall time on a device that is not in London", () => {
    // 20:42 UTC is 21:42 BST. Built from the device clock, the default read
    // 21:00, which the London future check refuses, so Save plan stayed
    // disabled for every evening user whose device is not on London time.
    process.env.TZ = "UTC";
    const now = new Date("2026-10-04T20:42:30.000Z");
    const value = defaultLondonStartInput(now);
    expect(value).toBe("2026-10-04T22:00");
    expect(resolveFutureLondonStartIso(value, null, now)).toBe("2026-10-04T21:00:00.000Z");
  });

  it("moves to tomorrow at 19:00 London from 22:30, never a first pint near midnight", () => {
    process.env.TZ = "America/Los_Angeles";
    // 21:29 UTC is 22:29 BST: still tonight.
    expect(defaultLondonStartInput(new Date("2026-10-15T21:29:00.000Z"))).toBe("2026-10-15T22:45");
    // 21:30 UTC is 22:30 BST.
    expect(defaultLondonStartInput(new Date("2026-10-15T21:30:00.000Z"))).toBe("2026-10-16T19:00");
    // 22:30 UTC is 23:30 BST: the sprint saw a 23:45 default here.
    const late = new Date("2026-10-15T22:30:00.000Z");
    const value = defaultLondonStartInput(late);
    expect(value).toBe("2026-10-16T19:00");
    expect(resolveFutureLondonStartIso(value, null, late)).toBe("2026-10-16T18:00:00.000Z");
    // Across the month and the year, in GMT.
    expect(defaultLondonStartInput(new Date("2026-12-31T23:10:00.000Z"))).toBe("2027-01-01T19:00");
  });
});

describe("Wave 2.2 typed handoff and stale constraint retraction", () => {
  const generatedContext: NightContext = {
    nightArea: "bermondsey-london-bridge",
    daypart: "after_work",
    partyType: "friends",
    groupSize: 5,
    budget: "value",
    budgetLimitPence: 2500,
    zeroProof: true,
    wetherspoonsPreferred: false,
    atmosphere: ["quiet"],
    foodNeeds: ["vegan"],
    accessibility: ["step-free", "accessible-toilet"],
    transportConstraints: ["tube"],
  };

  it("preserves exact dated time, ceiling and accessibility constraints", () => {
    const draft = answeredDraft();
    expect(planIntakeHandoff(draft)).toEqual({
      version: 1,
      area: { kind: "night-patch", id: "london-bridge" },
      timeWindow: {
        id: "after-work",
        start: "17:30",
        end: "20:30",
        exactStartIso: "2026-07-20T16:30:00.000Z",
      },
      groupSize: 5,
      budget: { tier: "value", limitPence: 2500 },
      accessibilityNeeds: ["step-free", "accessible-toilet"],
      skipped: [],
    });
    expect(planIntakeNightContextPatch(draft)).toEqual({
      nightArea: "bermondsey-london-bridge",
      daypart: "after_work",
      groupSize: 5,
      budget: "value",
      budgetLimitPence: 2500,
      accessibility: ["step-free", "accessible-toilet"],
    });
  });

  const ownedFields: Record<PlanIntakeStep, Array<keyof NightContext>> = {
    area: ["nightArea", "areaFocus"],
    "time-window": ["daypart"],
    "group-size": ["groupSize"],
    budget: ["budget", "budgetLimitPence"],
    accessibility: ["accessibility"],
  };

  for (const step of PLAN_INTAKE_STEPS) {
    it(`removes stale ${step} fields after answer, generate, reopen and skip`, () => {
      const skipped = settlePlanIntakeStep(reopenPlanIntakeStep(answeredDraft(), step), { skip: true });
      const body = buildPlanGenerationIntakeBody(skipped, "", generatedContext);
      for (const field of ownedFields[step]) {
        expect(body.context).not.toHaveProperty(field);
      }
      expect(body.intake.skipped).toContain(step);
    });
  }

  it("threads an exact accepted Venue anchor through generation intake", () => {
    const anchor = {
      venueId: "venue-intent",
      source: "near" as const,
      cityId: "manchester" as const,
      acceptedArea: { kind: "night-patch" as const, id: "soho" as const },
      startsAt: "2026-07-24T20:00:00.000Z",
    };
    const body = buildPlanGenerationIntakeBody(
      answeredDraft(),
      "quiet pints",
      generatedContext,
      {},
      anchor,
    );

    expect(body.cityId).toBe("manchester");
    expect(body.anchor).toEqual({
      venueId: anchor.venueId,
      source: anchor.source,
      acceptedArea: anchor.acceptedArea,
      startsAt: anchor.startsAt,
    });
    expect(Object.keys(body.anchor ?? {})).toEqual([
      "venueId", "source", "acceptedArea", "startsAt",
    ]);
  });

  it("does not silently coerce Hackney into a different generation area", () => {
    const draft = createPlanIntakeDraft({ kind: "patch", id: "hackney" });
    expect(planIntakeHandoff(draft).area).toEqual({ kind: "night-patch", id: "hackney" });
    expect(planIntakeNightContextPatch(draft)).not.toHaveProperty("nightArea");
  });
});

describe("the day a plan start names", () => {
  it.each([
    ["2026-12-27T04:00", "2026-12-27T00:30:00Z", "Today, 4:00 am"],
    ["2026-12-27T13:00", "2026-12-27T10:00:00Z", "Today, 1:00 pm"],
    ["2026-12-27T19:00", "2026-12-27T10:00:00Z", "Tonight, 7:00 pm"],
    ["2026-12-27T00:45", "2026-12-27T00:30:00Z", "Tonight, 12:45 am"],
    ["2026-12-27T19:00", "2026-12-27T00:30:00Z", "This evening, 7:00 pm"],
  ])("a start at %s, read at %s, is %s", (start, now, label) => {
    expect(planStartLabel(start, new Date(now))).toBe(label);
  });

  it.each([
    ["2026-12-26T23:10:00Z", "2026-12-27T19:00", "Tomorrow", "Tomorrow"],
    ["2026-12-27T00:30:00Z", "2026-12-27T19:00", "This evening", "This evening"],
    ["2026-12-27T00:30:00Z", "2026-12-27T00:45", "This evening", undefined],
  ])("at %s with %s set, the coming evening has a button", (now, start, first, chosen) => {
    const at = new Date(now);
    const choices = planDayChoices(start, at, tonightLondonStartInput(at));
    expect(choices[0]).toMatchObject({ value: "2026-12-27T19:00", label: first });
    expect(choices.find((choice) => choice.chosen)?.label).toBe(chosen);
  });

  it("keeps an exact early start on a later day when the host changes dates", () => {
    const at = new Date("2026-12-27T00:30:00Z");
    const choices = planDayChoices("2026-12-28T01:15", at, tonightLondonStartInput(at));
    expect(choices.find(choice => choice.chosen)?.value).toBe("2026-12-28T01:15");
    expect(choices[2]?.value).toBe("2026-12-29T01:15");
    expect(choices[0]).toMatchObject({ value: "2026-12-27T19:00", label: "This evening" });
  });
});
