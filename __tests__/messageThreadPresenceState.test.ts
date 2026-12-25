import { describe, expect, it } from "vitest";
import { INITIAL_THREAD_PRESENCE, transitionThreadPresence, type ThreadPresenceState, type ThreadPresenceEvent } from "@/lib/messageThreadPresenceState";

const binding = { token: "device", bearer: "session", sessionId: "session-id" };
const lease = { ...binding, activityId: 17 };
const states: ThreadPresenceState[] = [
  INITIAL_THREAD_PRESENCE,
  { phase: "loading", revision: 1, reuse: false },
  { phase: "reserving", revision: 1, binding },
  { phase: "visible", revision: 1, lease },
  { phase: "hidden", revision: 2, lease },
  { phase: "stopped", revision: 3, lease },
  { phase: "paused", revision: 4, lease, departureRevision: 2 },
];

describe("asynchronous thread presence transitions", () => {
  it.each([0, 1, 2, 3, 4, 6])("fences each live phase on hide, departure, unmount and ownership loss: %s", index => {
    const state = states[index]!;
    for (const event of [{ type: "hide" }, { type: "depart", departureRevision: 3 }, { type: "stop" }, { type: "ownership-lost" }] satisfies ThreadPresenceEvent[]) {
      const next = transitionThreadPresence(state, event);
      if ((state.phase === "hidden" || state.phase === "paused") && event.type === "hide") {
        expect(next.state).toBe(state);
        continue;
      }
      expect(next.state.revision).toBe(state.revision + 1);
      expect(next.effects).toContainEqual({ type: "abort" });
      const clears = next.effects.filter(effect => effect.type === "send");
      expect(clears).toEqual(state.lease && event.type !== "ownership-lost" ? [{ type: "send", revision: state.revision + 1, lease, visible: false }] : []);
    }
  });
  it("clears the old binding and reserves for another device or session", () => {
    for (const nextBinding of [{ ...binding, token: "other-device" }, { ...binding, sessionId: "other-session" }]) {
      const loading = transitionThreadPresence(states[3]!, { type: "refresh" }).state;
      const next = transitionThreadPresence(loading, { type: "credentials", revision: 2, binding: nextBinding });
      expect(next.state.phase).toBe("reserving");
      expect(next.effects).toEqual([{ type: "send", revision: 2, lease, visible: false }, { type: "reserve", revision: 2, binding: nextBinding }]);
    }
  });
  it("resumes only the confirmed departed binding and never an unmounted lifetime", () => {
    const paused = states[6]!;
    for (const event of [{ type: "refresh" }, { type: "hide" }, { type: "restored", departureRevision: 1, ...binding }, { type: "restored", departureRevision: 2, ...binding, token: "other" }, { type: "restored", departureRevision: 2, ...binding, sessionId: "other" }] satisfies ThreadPresenceEvent[]) {
      expect(transitionThreadPresence(paused, event).state).toBe(paused);
    }
    const restored: ThreadPresenceEvent = { type: "restored", departureRevision: 2, token: binding.token, sessionId: binding.sessionId };
    const next = transitionThreadPresence(paused, restored);
    expect(next.state).toEqual({ phase: "hidden", revision: 5 });
    expect(transitionThreadPresence(next.state, { type: "refresh" }).effects).toEqual([{ type: "credentials", revision: 6 }]);
    expect(transitionThreadPresence(states[5]!, restored).state).toBe(states[5]);
  });
  it.each(states)("refuses stale async completions without allocation in $phase", state => {
    for (const event of [
      { type: "credentials", revision: 99, binding },
      { type: "reserved", revision: 99, activityId: 18 },
      { type: "failed", revision: 99 },
      { type: "delivered", revision: 99, applied: true },
      { type: "notifications-loaded", revision: 99 },
    ] satisfies ThreadPresenceEvent[]) {
      const result = transitionThreadPresence(state, event);
      expect(result.state).toBe(state);
      expect(result.effects).toEqual([]);
    }
  });
});
