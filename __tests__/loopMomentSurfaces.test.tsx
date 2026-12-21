// @vitest-environment jsdom

// Each loop moment is sent from the screen that a person sees, once, and only after it really happened.

import { act, useSyncExternalStore, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const PLAN = "11111111-1111-4111-8111-111111111111";
const STORY = "0b6d6f4e-3f6f-4d0a-9d2e-3c1f0d2a5b7c";
const sent = vi.hoisted(() => ({ events: [] as [name: string, props?: unknown][] }));
const story = vi.hoisted(() => ({ visibility: "public" as "public" | "unlisted" }));

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ usePathname: () => "/tonight", notFound: () => { throw new Error("notFound"); } }));
vi.mock("@/lib/analytics", () => ({
  trackEvent: (name: string, props?: unknown) => { sent.events.push(props ? [name, props] : [name]); },
  trackMeaningfulCoreAction: (action: string) => { sent.events.push(["meaningful_core_action", action]); },
}));
vi.mock("@/components/nav/SiteNav", () => ({ default: () => null }));
vi.mock("@/components/nav/NowSegment", () => ({ default: () => null }));
vi.mock("@/components/auth/useViewerHandle", () => ({ useViewerHandle: () => null }));
vi.mock("@/components/night/useActivePlan", async () => {
  const { readActivePlan, subscribeActivePlan } = await import("@/lib/activePlan");
  const raw = () => JSON.stringify(readActivePlan());
  return { useActivePlan: () => ({ ref: JSON.parse(useSyncExternalStore(subscribeActivePlan, raw)) }) };
});
vi.mock("@/lib/nightModeHandoff", () => ({
  useNightModeEndingOwner: () => ({ expanded: true, open: vi.fn(), collapse: vi.fn() }),
}));
vi.mock("@/lib/planSessionCapability", () => ({
  fetchPlanSeat: (input: string, init?: RequestInit) => fetch(input, init),
  parsePlanCapabilitySnapshot: () => ({ token: "member-token", collaborationAuthorized: true, role: "host" }),
  planCapabilityEvent: (id: string) => `pubmax:plan-capability:${id}`,
  readPlanCapabilitySnapshot: () => "member-token|1|host",
  restorePlanCapability: vi.fn().mockResolvedValue(null),
  writePlanCapability: vi.fn(),
}));
vi.mock("@/lib/venuesSlim", () => ({ loadSlimVenues: vi.fn().mockResolvedValue([]) }));
vi.mock("@/lib/authedFetch", () => ({ authedActionFetch: vi.fn() }));
vi.mock("@/lib/nightMemoryStore", () => ({
  readPublishedRecapSource: async () => ({
    status: "found",
    source: {
      story: { id: STORY, title: "Friday orbit", status: "published", visibility: story.visibility, publishedAt: "2026-09-04T22:00:00Z" },
      moments: [{ id: "m1", ownerId: "host", kind: "quote", caption: "One more side quest", venueId: null, occurredAt: "2026-09-04T20:00:00Z" }],
    },
  }),
}));

import PublicRecapPage from "@/app/recap/[storyId]/page";
import TodayClient from "@/app/today/TodayClient";
import NightModeCard from "@/components/night/NightModeCard";
import { writeActivePlan } from "@/lib/activePlan";
import { BRIEFING_PUSH_URL } from "@/lib/briefingArrival";
import { buildDayGreeting } from "@/lib/dayGreeting";

const night = {
  plan: {
    id: PLAN, title: "Tonight", startTime: "2026-07-13T19:00:00.000Z", createdAt: "2026-07-13T12:00:00.000Z",
    routeRevision: 1, status: "active",
  },
  stops: [{ venueId: "venue-122cuu1", venueName: "The George", position: 1 }],
  crew: [],
  context: { nightArea: "clapham" },
};
const allDay = [{ open: "00:00", close: "00:00", closesNextDay: true }];
const weekly = { monday: allDay, tuesday: allDay, wednesday: allDay, thursday: allDay, friday: allDay, saturday: allDay, sunday: allDay };
const grill = {
  id: "kebab-1", name: "The Late Grill", category: "kebab", confidence: "medium",
  hours: { service: "Open until 03:00", weekly }, walkingDetour: { minutes: 4 },
  provenance: { source: "The Late Grill", sourceUrl: "https://example.test/menu", observedAt: "2026-07-01" },
  anchor: { label: "Doner", price: 7 },
};

let container: HTMLDivElement;
let root: Root;
let food: () => Response | Promise<Response>;
let save: (ending: string, endingSelection?: unknown) => Response;
let stops: { venueId: string; venueName: string; position: number }[];

const show = (screen: ReactNode) => act(async () => root.render(screen));
const moments = (...names: string[]) => sent.events.filter(([name]) => names.includes(name));
const endWithTheGrill = async () => {
  await show(<NightModeCard />);
  await vi.waitFor(async () => {
    await act(async () => undefined);
    expect(container.querySelector('[aria-label="Confirm food ending with The Late Grill"]')).not.toBeNull();
  });
  await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Confirm food ending with The Late Grill"]')!.click());
};

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  sent.events = [];
  food = () => Response.json({ terminals: [grill] });
  stops = night.stops;
  writeActivePlan({ id: PLAN, startTime: night.plan.startTime, stopIndex: 0, endingPreview: "food" });
  save = (ending, endingSelection) => Response.json({
    ...night, ending,
    completion: { id: "completion-1", planId: PLAN, ending, endingSelection, completedAt: "2026-07-13T23:00:00.000Z", routeSnapshot: night.stops },
    eventTokens: { planCompleted: "token-1", meaningfulCoreAction: "token-2" },
  });
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("/complete")) {
      const { ending, endingSelection } = JSON.parse(String(init?.body));
      return save(ending, endingSelection);
    }
    if (url.includes("/getin")) return Response.json({ planId: PLAN, stops: [] });
    if (url.includes(`/api/plans/${PLAN}`)) return Response.json({ ...night, stops });
    if (url.includes("/api/late-food")) return food();
    return Response.json({});
  });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("the food ending on the night card", () => {
  it("counts the food list once, then the ending and its night in the same save", async () => {
    await endWithTheGrill();
    expect(moments("late_food_viewed")).toEqual([["late_food_viewed", { resultBand: "1-3" }]]);
    expect(moments("late_food_added", "plan_completed", "meaningful_core_action")).toEqual([
      ["late_food_added", { confidence: "medium" }],
      ["plan_completed", { ending: "food" }],
      ["meaningful_core_action", "plan_completed"],
    ]);
  });

  it("does not count an ending that the server refused", async () => {
    save = () => Response.json({ error: "Changed" }, { status: 409 });
    await endWithTheGrill();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("This route changed");
    expect(moments("late_food_added", "plan_completed", "meaningful_core_action")).toEqual([]);
  });
});

describe("a food read that has not answered, or that failed", () => {
  const NO_FOOD = /No late food/;
  const tap = async (label: string) => {
    const button = [...container.querySelectorAll("button")].find((candidate) => candidate.textContent?.includes(label));
    expect(button, label).toBeDefined();
    await act(async () => { button!.focus(); button!.click(); });
  };
  const shows = (text: string) => vi.waitFor(async () => {
    await act(async () => undefined);
    expect(container.textContent).toContain(text);
  });

  it.each([
    ["never answers", () => new Promise<Response>(() => undefined), "Checking late food"],
    ["fails", () => Response.json({ error: "Down" }, { status: 503 }), "We couldn't check late food."],
  ])("%s: claims no result, counts nothing, and still lets the night end", async (_case, read, words) => {
    food = read;
    await show(<NightModeCard />);
    await shows(words);
    expect(container.textContent).not.toMatch(NO_FOOD);

    await tap("Get home");
    await tap("Confirm Get home ending");
    expect(moments("late_food_viewed", "late_food_added", "plan_completed")).toEqual([["plan_completed", { ending: "get_home" }]]);
  });

  it.each([
    ["the list", [grill], "The Late Grill", "1-3"],
    ["a real none", [], "No late food worth pointing you to round here yet.", "0"],
  ])("reads again on Retry, and counts %s once", async (_case, terminals, words, resultBand) => {
    food = () => Response.json({ error: "Down" }, { status: 503 });
    await show(<NightModeCard />);
    await shows("We couldn't check late food.");
    await tap("Retry");
    await shows("We couldn't check late food.");
    expect(moments("late_food_viewed")).toEqual([]);

    food = () => Response.json({ terminals });
    await tap("Retry");
    await shows(words);
    expect(moments("late_food_viewed")).toEqual([["late_food_viewed", { resultBand }]]);
    expect(document.activeElement).toBe(container.querySelector('[aria-label="Choose a food ending"]'));
  });

  it("says each outcome in one status line that stays on the page", async () => {
    let answer!: (response: Response) => void;
    food = () => new Promise<Response>((resolve) => { answer = resolve; });
    await show(<NightModeCard />);
    await shows("Checking late food");
    const line = [...container.querySelectorAll('[role="status"]')].find((status) => status.textContent === "Checking late food…")!;
    const outcomes = [Response.json({ error: "Down" }, { status: 503 }), Response.json({ error: "Down" }, { status: 503 }), Response.json({ terminals: [grill] })];
    const said: (string | null)[] = [];
    for (const outcome of outcomes) {
      if (said.length) await tap("Retry");
      said.push(line.textContent);
      await act(async () => answer(outcome));
      await act(async () => undefined);
      said.push(line.textContent);
    }
    expect(line.isConnected).toBe(true);
    expect(said).toEqual([
      "Checking late food…", "We couldn't check late food.Retry",
      "Checking late food…", "We couldn't check late food.Retry",
      "Checking late food…", "Late food nearby: 1 place",
    ]);
  });

  it.each([
    ["was read before", true],
    ["arrives late", false],
  ])("never offers the food of an earlier stop, when that list %s", async (_case, readBefore) => {
    stops = [{ venueId: "venue-landor", venueName: "The Landor", position: 1 }, { venueId: "venue-122cuu1", venueName: "The George", position: 2 }];
    const answers: ((response: Response) => void)[] = [];
    food = () => new Promise<Response>((resolve) => { answers.push(resolve); });
    await show(<NightModeCard />);
    await vi.waitFor(() => expect(answers).toHaveLength(1));
    const landor = () => act(async () => answers[0]!(Response.json({ terminals: [grill] })));
    if (readBefore) await landor();
    const next = await vi.waitFor(() => container.querySelector<HTMLButtonElement>('[aria-label^="Next, The George"]')!);
    await act(async () => next.click());
    await tap("Find food");
    await shows("Checking late food");
    expect(container.textContent).not.toContain("The Late Grill");

    await act(async () => answers[1]!(Response.json({ error: "Down" }, { status: 503 })));
    if (!readBefore) await landor();
    await shows("We couldn't check late food.");
    expect(container.textContent).not.toContain("The Late Grill");
    expect(moments("late_food_viewed")).toEqual([]);
  });

  describe("when a place closes while the card is open", () => {
    const tenPm = [{ open: "12:00", close: "22:00", closesNextDay: false }];
    const early = { ...grill, id: "burger-1", name: "The Early Burger", hours: { service: "Open until 22:00", weekly: { ...weekly, monday: tenPm, sunday: tenPm } } };
    const rows = () => [...container.querySelectorAll<HTMLButtonElement>('[aria-label^="Confirm food ending"]')];
    const at = (time: string) => act(async () => {
      vi.setSystemTime(new Date(`2026-07-13T${time}:00.000Z`));
      window.dispatchEvent(new Event("focus"));
    });
    let reads: number;
    let answer: unknown[];

    beforeEach(() => {
      vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-07-13T20:30:00.000Z") });
      reads = 0;
      food = () => { reads += 1; return Response.json({ terminals: answer }); };
    });

    it("keeps every row in its place, and does not let the person choose the closed one", async () => {
      answer = [early, grill];
      await show(<NightModeCard />);
      await shows("The Early Burger");
      const before = rows();
      before[0]!.focus();

      await at("21:00");
      expect(rows()).toEqual(before);
      expect(before.map((row) => row.getAttribute("aria-label"))).toEqual([
        "Confirm food ending with The Early Burger. Closed now", "Confirm food ending with The Late Grill",
      ]);
      expect(before[0]!.closest("li")!.textContent).toContain("Closed now");
      expect(document.activeElement).toBe(before[0]);
      expect(before[0]!.disabled, "a disabled button drops the focus in a browser").toBe(false);
      expect(reads).toBe(1);

      await act(async () => before[0]!.click());
      expect(moments("late_food_added", "plan_completed")).toEqual([]);
      await act(async () => before[1]!.click());
      expect(moments("late_food_added")).toHaveLength(1);
    });

    it("reads again only when the person asks, after every place has closed", async () => {
      answer = [early];
      await show(<NightModeCard />);
      await shows("The Early Burger");
      expect(container.textContent).not.toContain("Check for food that is open");

      await at("21:00");
      expect(rows()).toHaveLength(1);
      expect(reads).toBe(1);
      answer = [];
      await tap("Check for food that is open");
      await shows("No late food worth");
      expect(rows()).toHaveLength(0);
      expect(moments("late_food_viewed")).toEqual([["late_food_viewed", { resultBand: "1-3" }], ["late_food_viewed", { resultBand: "0" }]]);
    });

    it("keeps the chosen place on the finished night, from the saved ending", async () => {
      answer = [early, grill];
      await show(<NightModeCard />);
      await shows("The Early Burger");
      await act(async () => rows()[0]!.click());
      const finished = () => container.querySelector(".nightCard__endingResult")?.textContent;
      await vi.waitFor(() => expect(finished()).toContain("The Early Burger"));
      const saved = finished();
      expect(saved).not.toContain("The Late Grill");

      answer = [];
      await at("23:00");
      await tap("Discard local recap");
      expect(finished()).toBe(saved);
    });
  });

  it("puts a place that arrives later below the places that already show", async () => {
    const { loadSlimVenues } = await import("@/lib/venuesSlim");
    let arrive!: (rows: unknown[]) => void;
    vi.mocked(loadSlimVenues).mockReturnValueOnce(new Promise((resolve) => { arrive = resolve as typeof arrive; }) as never);
    await show(<NightModeCard />);
    await shows("The Late Grill");
    food = () => Response.json({ terminals: [{ ...grill, id: "noodles-1", name: "Near Noodles" }, { ...grill, walkingDetour: { minutes: 9 } }] });
    await act(async () => arrive([{ id: "venue-122cuu1", name: "The George", lat: 51.46, lng: -0.13 }]));
    await shows("Near Noodles");
    expect([...container.querySelectorAll(".nightCard__foodList li")].map((row) => row.textContent)).toEqual([
      expect.stringMatching(/The Late Grill.*9 min/), expect.stringContaining("Near Noodles"),
    ]);
  });
});

describe("the morning brief", () => {
  const now = new Date("2026-10-30T11:00:00.000Z");
  const today = (
    <TodayClient dateLabel="Friday 30 October" nowIso={now.toISOString()} weather={null} weatherByArea={{}} fact={null}
      pintsIndex={{}} quietPint={null} greeting={buildDayGreeting({ now, weather: null, dateLabel: "Friday 30 October", name: null })} />
  );

  it.each([
    ["the link in its notification", BRIEFING_PUSH_URL, [["briefing_viewed", { personalized: false, muted: false }], ["briefing_opened"]]],
    ["any other way", "/today", [["briefing_viewed", { personalized: false, muted: false }]]],
  ])("counts one read when it opens by %s", async (_way, url, expected) => {
    window.history.replaceState(null, "", url);
    await show(today);
    await show(today);
    expect(moments("briefing_viewed", "briefing_opened")).toEqual(expected);
  });
});

it.each(["public", "unlisted"] as const)("counts one read of a published recap, as %s", async (visibility) => {
  story.visibility = visibility;
  await show(await PublicRecapPage({ params: Promise.resolve({ storyId: STORY }) }));
  expect(container.textContent).toContain("Friday orbit");
  expect(moments("recap_viewed", "memory_reviewed")).toEqual([["recap_viewed", { visibility }]]);
});
