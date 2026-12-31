import { describe, expect, it } from "vitest";

import { liveWalkLines } from "@/components/map/liveWalk/liveWalkLayer";
import { LIVE_WALK_START, liveWalkView, transitionLiveWalk, type LiveWalkEvent, type LiveWalkState } from "@/lib/liveWalkMachine";
import type { LngLat, ViewerWalk } from "@/lib/walkRoute";

const PUB: LngLat = [-0.1344, 51.5113];
const START: LngLat = [-0.1315, 51.5113];
/** About 25 m from the pub's own point, where the street route stops. */
const KERB: LngLat = [-0.1344, 51.511075];
const STREETS: ViewerWalk = { source: "ors", coordinates: [START, [-0.1344, 51.5109], KERB], steps: [] };
const STRAIGHT: ViewerWalk = { source: "straight", coordinates: [START, PUB], steps: [] };

const fix = (at: LngLat, now = 0, accuracyMetres = 8): LiveWalkEvent => ({ type: "fix", at, accuracyMetres, now });
const run = (events: LiveWalkEvent[], from: LiveWalkState = LIVE_WALK_START) =>
  events.reduce((step, event) => transitionLiveWalk(step.state, event, PUB), { state: from } as ReturnType<typeof transitionLiveWalk>);
const routed = (attempt: number, walk: ViewerWalk | null): LiveWalkEvent => ({ type: "routed", attempt, walk });

const asked = run([fix(START)]).state;
const walking = run([fix(START), routed(1, STREETS)]).state;
const arrived = run([fix(PUB)]).state;
const refused = run([{ type: "refused" }]).state;
const NORTH: LngLat = [-0.133, 51.5135];

describe("the live walk machine", () => {
  it.each<[string, LiveWalkState, LiveWalkEvent, LiveWalkState["status"], number | undefined]>([
    ["asks for a route on the first fix", LIVE_WALK_START, fix(START), "finding", 1],
    ["is lost when no fix ever lands", LIVE_WALK_START, { type: "unclear" }, "lost", undefined],
    ["recovers from lost", { status: "lost", ask: null }, fix(START), "finding", 1],
    ["ends when location is refused", walking, { type: "refused" }, "refused", undefined],
    ["walks the streets it is given", asked, routed(1, STREETS), "walking", undefined],
    ["draws a straight line when the router fails", asked, routed(1, null), "walking", undefined],
    ["is far past walking distance", walking, fix([0.1, 51.5113]), "far", undefined],
    ["asks again when the reader comes back in range", { status: "far", km: 9, ask: null }, fix(START), "finding", 1],
    ["arrives at the pub", walking, fix(PUB), "arrived", undefined],
    ["arrives where the streets stop short of the pub", walking, fix(KERB), "arrived", undefined],
    ["does not arrive on a vague fix", walking, fix(PUB, 0, 700), "walking", undefined],
    ["does not arrive on a vague first fix", LIVE_WALK_START, fix(PUB, 0, 700), "finding", 1],
  ])("%s", (_name, state, event, status, attempt) => {
    const step = transitionLiveWalk(state, event, PUB);
    expect(step.state.status).toBe(status);
    expect(step.effect?.attempt).toBe(attempt);
  });

  it("reroutes after two fixes off the line, and not inside the gap", () => {
    expect(run([fix(NORTH, 30_000)], walking).effect).toBeUndefined();
    expect(run([fix(NORTH, 5_000), fix(NORTH, 6_000)], walking).effect).toBeUndefined();
    expect(run([fix(NORTH, 30_000), fix(NORTH, 31_000)], walking).effect).toEqual({ type: "ask", from: NORTH, attempt: 2 });
  });

  it("keeps the streets when a reroute only finds a straight line", () => {
    const rerouting = run([fix(NORTH, 30_000), fix(NORTH, 31_000)], walking).state;
    expect(run([routed(2, STRAIGHT)], rerouting).state).toMatchObject({ status: "walking", walk: STREETS });
  });

  it.each<[string, LiveWalkState, LiveWalkEvent]>([
    ["a late answer", walking, routed(1, STRAIGHT)],
    ["an answer to another request", asked, routed(7, STREETS)],
    ["a vague reading mid-walk", walking, { type: "unclear" }],
    ["a fix after arriving", arrived, fix(START)],
    ["a fix after a refusal", refused, fix(START)],
  ])("ignores %s", (_name, state, event) => {
    expect(transitionLiveWalk(state, event, PUB).state).toBe(state);
  });
});

describe("the live walk line", () => {
  it("puts dots from the end of the street to the pub, and none across a long gap", () => {
    const south = (metres: number): LngLat => [PUB[0], PUB[1] - metres / 111_320];
    const doors = (metres: number) => liveWalkLines({ walked: [START, START], ahead: [START, south(metres)] }, PUB).features.filter((feature) => feature.properties?.door);
    expect(doors(20)).toHaveLength(1);
    expect(doors(20)[0]?.geometry).toMatchObject({ coordinates: [south(20).map((n) => expect.closeTo(n, 5)), PUB] });
    expect(doors(3)).toEqual([]);
    expect(doors(40)).toEqual([]);
  });

  it("counts the gap to a pub the street ends too far from, and says so", () => {
    const south = (metres: number): LngLat => [PUB[0], PUB[1] - metres / 111_320];
    const left = (gap: number) => {
      const walk: ViewerWalk = { source: "ors", coordinates: [south(gap + 100), south(gap)], steps: [] };
      return liveWalkView({ status: "walking", at: south(gap + 100), walk, fixesOff: 0, ask: { attempt: 1, askedAt: 0, open: false } }, PUB);
    };
    expect(left(60)).toMatchObject({ estimate: false, apart: true, metresLeft: expect.closeTo(160, 0) });
    expect(left(20)).toMatchObject({ estimate: false, apart: false, metresLeft: expect.closeTo(120, 0) });
  });

  it("arrives at a street end the dots join to the pub, and at the pub itself across a longer gap", () => {
    const south = (metres: number): LngLat => [PUB[0], PUB[1] - metres / 111_320];
    const at = (gap: number, point: LngLat) => {
      const walk: ViewerWalk = { source: "ors", coordinates: [south(gap + 100), south(gap)], steps: [] };
      return transitionLiveWalk({ status: "walking", at: south(gap + 100), walk, fixesOff: 0, ask: { attempt: 1, askedAt: 0, open: false } }, fix(point), PUB).state;
    };
    const end = at(60, south(60));
    expect(end.status).toBe("walking");
    expect(liveWalkView(end, PUB)).toMatchObject({ apart: true, metresLeft: expect.closeTo(60, 0) });
    expect(at(60, PUB).status).toBe("arrived");
    expect(at(20, south(20)).status).toBe("arrived");
  });
});
