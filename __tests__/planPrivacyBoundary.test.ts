import { describe, expect, it, vi } from "vitest";

import type { PlanState } from "@/lib/plan";
import { resolvePlanProjection } from "@/lib/planPrivacyBoundary.server";
import { planMemberSeatResult } from "@/lib/planStore";

const PLAN_ID = "11111111-1111-4111-8111-111111111111";
const TOKEN = "member-capability-token";

function planState(): PlanState {
  return {
    plan: {
      id: PLAN_ID,
      title: "Private stag route",
      startTime: "2026-07-24T19:00:00.000Z",
      createdAt: "2026-07-24T12:00:00.000Z",
      status: "ready",
    },
    stops: [
      { venueId: "venue-the-dove", venueName: "The Dove", position: 0 },
      { venueId: "venue-the-anchor", venueName: "The Anchor", position: 1 },
    ],
    crew: [{ id: "c1", name: "Dave" }] as PlanState["crew"],
    context: null,
    actions: [],
    ending: null,
  };
}

function request(withCapability: boolean): Request {
  return new Request(`http://localhost/api/plans/${PLAN_ID}`, {
    headers: withCapability ? { authorization: `Bearer ${TOKEN}` } : {},
  });
}

type Seat = Awaited<ReturnType<typeof planMemberSeatResult>>;
const lookupReturning = (value: Seat): typeof planMemberSeatResult =>
  (async () => value) as unknown as typeof planMemberSeatResult;
const identity = (role: "host" | "guest"): Seat =>
  ({ ok: true, seat: { identity: { memberId: "c1", role, collaborationAuthorized: role === "host" }, userId: null } }) as Seat;

type ResolveOptions = { cap: boolean; lookup?: typeof planMemberSeatResult };

function resolveOrFail(opts: ResolveOptions) {
  return resolvePlanProjection({
    request: request(opts.cap),
    planId: PLAN_ID,
    state: planState(),
    seatLookup: opts.lookup,
  });
}

async function resolve(opts: ResolveOptions) {
  const p = await resolveOrFail(opts);
  if ("response" in p) throw new Error(`unexpected ${p.response.status}`);
  return p;
}

describe("resolvePlanProjection \u2014 a capability is the whole question", () => {
  it("a valid HOST capability returns member state, with no flag to switch it off", async () => {
    const p = await resolve({ cap: true, lookup: lookupReturning(identity("host")) });
    expect(p.visibility).toBe("member");
    if (p.visibility === "member") expect(p.state.stops).toHaveLength(2);
  });

  it("a joined GUEST's capability returns member state", async () => {
    const p = await resolve({ cap: true, lookup: lookupReturning(identity("guest")) });
    expect(p.visibility).toBe("member");
    if (p.visibility === "member") expect(p.state.stops).toHaveLength(2);
  });

  it("no capability returns preview", async () => {
    const p = await resolve({ cap: false, lookup: lookupReturning(identity("host")) });
    expect(p.visibility).toBe("preview");
  });

  it("a missing/expired/revoked/wrong-plan identity returns preview", async () => {
    const p = await resolve({ cap: true, lookup: lookupReturning({ ok: true, seat: null } as Seat) });
    expect(p.visibility).toBe("preview");
  });

  it("a store error answers its retryable 503 with no Plan data (fail closed)", async () => {
    const p = await resolveOrFail({ cap: true, lookup: lookupReturning({ ok: false } as Seat) });
    if (!("response" in p)) throw new Error("expected the retryable failure");
    expect(p.response.status).toBe(503);
    expect(await p.response.text()).not.toMatch(/Private stag route|The Dove/);
  });

  it("a lookup that throws returns preview (fail closed)", async () => {
    const throwing = (async () => { throw new Error("db down"); }) as unknown as typeof planMemberSeatResult;
    const p = await resolve({ cap: true, lookup: throwing });
    expect(p.visibility).toBe("preview");
  });

  it("a preview projection serializes with no venue ids or names", async () => {
    const p = await resolve({ cap: false, lookup: lookupReturning(identity("host")) });
    const raw = JSON.stringify(p);
    expect(raw).not.toContain("venue-the-dove");
    expect(raw).not.toContain("The Dove");
    expect(raw).not.toContain("Private stag route");
  });

  // D01 regression (core-loop battle test, 5 Sep 2026): the member projection
  // sat behind PUBMAX_FRIEND_MEMBER_REHYDRATION_V2, so a deployment without
  // that variable answered the preview to a host reading their own plan. The
  // environment may no longer decide this.
  it.each([undefined, "", "0", "false", "off", "1", "true"])(
    "answers a host as a host, and a stranger a preview, whatever the retired flag says (%s)",
    async (flag) => {
      vi.stubEnv("PUBMAX_FRIEND_MEMBER_REHYDRATION_V2", flag);
      try {
        const host = await resolve({ cap: true, lookup: lookupReturning(identity("host")) });
        expect(host.visibility).toBe("member");
        const stranger = await resolve({ cap: false, lookup: lookupReturning(identity("host")) });
        expect(stranger.visibility).toBe("preview");
      } finally {
        vi.unstubAllEnvs();
      }
    },
  );
});
