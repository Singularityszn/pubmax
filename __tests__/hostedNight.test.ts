import { describe, expect, it, vi } from "vitest";
import { createHostedNight } from "@/lib/hostedNight.server";
import type { SocialCrewPageDTO } from "@/lib/socialCrew";

vi.mock("server-only", () => ({}));

const start = Date.parse("2027-01-08T19:00:00Z");
const crew = {
  crewId: "crew-1", startsAt: new Date(start).toISOString(), phase: "planning", visibility: "open",
  owner: { memberId: "h", handle: "host" }, occupiedPlaces: 2,
  members: [
    { memberId: "h", handle: "host", role: "owner", joinedAt: "2027-01-01" },
    { memberId: "c", handle: "second", role: "cohost", joinedAt: "2027-01-02" },
  ],
  admission: { capacity: 4, acceptsRequests: true },
} satisfies Pick<SocialCrewPageDTO, "crewId" | "startsAt" | "phase" | "visibility" | "owner" | "occupiedPlaces" | "members" | "admission">;

function setup(capacity = 4) {
  let now = start - 3600_000;
  const night = createHostedNight({ ...crew, admission: { ...crew.admission, capacity } }, {
    partyLimit: 3, offerMs: 60_000, clock: () => now,
    questions: [{ id: "rules", required: true }, { id: "quiz", required: false }],
    door: { opensAt: new Date(start).toISOString(), closesAt: new Date(start + 7200_000).toISOString() },
  });
  function join(id: string, size = 1, standby = false) {
    return night.act(id, { type: "register", size, standby, answers: { rules: true } });
  }
  const approve = (id: string, host = "h") => night.act(host, { type: "approve", id });
  return { night, join, approve, at: (time: number) => { now = time; } };
}

describe("one dated Crew roster", () => {
  it("serialises the last approval and checks the current co-host role on every decision", async () => {
    const { night, join, approve } = setup();
    join("a"); approve("a");
    join("b"); join("d");
    expect(approve("b", "d")).toBe("denied");
    const results = await Promise.all([Promise.resolve().then(() => approve("b", "c")), Promise.resolve().then(() => approve("d"))]);
    expect(results.sort()).toEqual(["confirmed", "full"]);
    expect(night.host("h")?.totals).toMatchObject({ confirmed: 4, remaining: 0, arrived: 0 });
    night.act("h", { type: "cohost", id: "c", enabled: false });
    expect(night.host("c")).toBeNull();
    expect(approve("d", "c")).toBe("denied");
    expect(night.act("b", { type: "withdraw" })).toBe("cancelled");
    expect(night.act("b", { type: "withdraw" })).toBe("unchanged");
    expect(night.host("h")?.totals.remaining).toBe(1);
  });

  it("counts the whole party, validates required answers without keeping any and never auto-approves a larger group", () => {
    const { night, join, approve } = setup(6);
    expect(night.form().questions).toEqual([{ id: "rules", required: true }, { id: "quiz", required: false }]);
    expect(night.act("a", { type: "register", size: 1, answers: {} })).toBe("invalid");
    expect(night.act("a", { type: "register", size: 1, answers: { rules: true, private: true } })).toBe("invalid");
    for (const n of [0, 1.5, NaN, 4]) expect(join("a", n)).toBe("invalid");
    join("a", 3); approve("a");
    expect(join("b", 3)).toBe("full");
    expect(night.guest("b")).toBeNull();
    expect(join("a", 2)).toBe("confirmed");
    expect(join("a", 1)).toBe("confirmed");
    expect(join("a", 3)).toBe("pending");
    expect(night.host("h")?.totals.confirmed).toBe(2);
    approve("a");
    expect(night.guest("a")?.codes).toHaveLength(3);
    expect(JSON.stringify(night.host("h"))).not.toContain("rules");
    night.act("a", { type: "withdraw" });
    expect(night.host("h")?.totals.remaining).toBe(4);
  });

  it("offers only approved parties in order, once, and expires before a simultaneous acceptance", () => {
    const { night, join, approve, at } = setup();
    join("a", 2); approve("a");
    join("unreviewed", 1, true);
    for (const id of ["b", "d", "e"]) {
      join(id, 2, true);
      expect(approve(id)).toBe("waiting");
    }
    night.act("a", { type: "withdraw" });
    night.act("a", { type: "withdraw" });
    const offer = night.guest("b")!.offer!;
    expect(offer.expiresAt).toBe(start - 3540_000);
    expect(night.guest("d")?.status).toBe("waiting");
    expect(night.host("c")?.totals).toMatchObject({ offered: 2, remaining: 0 });
    at(offer.expiresAt);
    expect(night.act("b", { type: "accept", offerId: offer.id })).toBe("stale");
    expect(night.guest("b")?.status).toBe("expired");
    expect(night.act("d", { type: "accept", offerId: offer.id })).toBe("stale");
    night.act("d", { type: "decline", offerId: night.guest("d")!.offer!.id });
    const accept = { type: "accept", offerId: night.guest("e")!.offer!.id } as const;
    expect(night.act("e", accept)).toBe("confirmed");
    expect(night.act("e", accept)).toBe("stale");
    expect(night.host("h")?.totals.confirmed).toBe(4);
  });

  it("scans individual admissions once, rejects a shared invitation, wrong date, revoked staff and withdrawn codes", () => {
    const { night, join, approve, at } = setup(6);
    join("a", 2); approve("a");
    join("b"); approve("b");
    const [first, second] = night.guest("a")!.codes;
    const cancelled = night.guest("b")!.codes[0]!;
    night.act("b", { type: "withdraw" });
    night.act("h", { type: "staff", id: "door", enabled: true });
    const scan = (code: string, actor = "door", date = crew.startsAt) => night.scan(actor, date, code);
    expect(scan(first!)).toEqual({ status: "closed" });
    at(start);
    expect(night.host("door")).toBeNull();
    expect(scan("/p/invitation")).toEqual({ status: "invalid" });
    expect(scan(first!, "door", "2027-01-09T19:00:00Z")).toEqual({ status: "wrong-date" });
    expect(scan(cancelled)).toEqual({ status: "cancelled" });
    expect(scan(first!)).toEqual({ status: "attended", at: start });
    at(start + 50);
    expect(scan(first!, "c")).toEqual({ status: "used", at: start });
    expect(night.host("h")?.totals.arrived).toBe(1);
    night.act("h", { type: "staff", id: "door", enabled: false });
    expect(scan(second!)).toEqual({ status: "denied" });
    expect(scan(second!, "h").status).toBe("attended");
    expect(night.host("h")?.totals.arrived).toBe(2);
  });

  it("keeps a late or lost guest in place until a host releases the no-show", () => {
    const { night, join, approve, at } = setup();
    join("a", 2); approve("a"); join("b", 2, true); approve("b");
    at(start);
    night.act("h", { type: "report", problem: "running_late" });
    night.act("a", { type: "report", problem: "lost" });
    expect(night.guest("a")?.help).toBe("contact-host");
    expect(night.guest("a")?.hostLate).toBe(true);
    const absent = { type: "absent", id: "a" } as const;
    night.act("h", absent); night.act("h", absent);
    expect(night.guest("b")?.status).toBe("waiting");
    const release = { type: "release", id: "a" } as const;
    expect(night.act("a", release)).toBe("denied");
    night.act("h", release); night.act("h", release);
    expect(night.guest("b")?.status).toBe("offered");
    expect(night.host("h")?.totals).toMatchObject({ offered: 2, arrived: 0 });
    expect(night.guest("a")?.codes).toEqual([]);
  });
});
describe("one local registration integration", () => {
  const approved = {
    crewId: crew.crewId, startsAt: crew.startsAt, hostHandle: "host", kind: "public" as const, acceptsRequests: true,
  };
  const input = { size: 1, answers: { rules: true } };

  it("uses the same roster for native and embedded replies and supersedes stale deliveries", () => {
    const { night, join, approve } = setup();
    join("a");
    const local = night.connect("h", () => approved)!;
    const first = local.register("a", 0, input)!;
    expect(first).toMatchObject({ size: 1, status: "pending", revision: 1 });
    expect(local.register("a", 0, input)).toEqual(first);
    const next = local.register("a", 1, { ...input, size: 2 })!;
    expect(next.reference).toBe(first.reference);
    expect(local.register("a", 0, input)).toBeNull();
    expect(local.register("a", 1, { ...input, size: 2 })).toEqual(next);
    expect(night.host("h")?.parties.filter((p) => p.id === "a")).toHaveLength(1);
    expect(local.delivery()).toEqual(next);
    expect(local.receipt(first)).toBe(false);
    expect(approve("a")).toBe("confirmed");
    const confirmed = local.delivery()!;
    expect(confirmed).toEqual({ reference: first.reference, revision: 3, status: "confirmed", size: 2 });
    expect(local.delivery()).toEqual(confirmed);
    expect(local.receipt(confirmed)).toBe(true);
    expect(local.receipt(confirmed)).toBe(false);
    expect(local.delivery()).toBeNull();
    expect(local.register("b", 0, input)).toBeNull();
    expect(night.guest("a")?.codes).toHaveLength(2);
    night.act("a", { type: "withdraw" });
    expect(local.delivery()?.status).toBe("cancelled");
    local.revoke();
    expect(local.delivery()).toBeNull();
    expect(local.register("b", 0, input)).toBeNull();
  });

  it("stops at a change of scope, withdrawal of publication or cancellation", () => {
    const { night } = setup();
    expect(night.connect("c", () => approved)).toBeNull();
    expect(night.connect("h", () => ({ ...approved, crewId: "another" }))).toBeNull();
    expect(night.connect("h", () => ({ ...approved, startsAt: "2028-01-08" }))).toBeNull();
    let visible = true;
    const link = night.connect("h", () => visible ? approved : null)!;
    link.register("a", 0, input);
    visible = false;
    expect(link.delivery()).toBeNull();
    visible = true;
    expect(link.delivery()).toBeNull();
    const other = night.connect("h", () => approved)!;
    other.register("b", 0, input);
    night.act("h", { type: "cancel" });
    expect(other.delivery()).toBeNull();
    expect(other.register("a", 0, input)).toBeNull();
    expect(night.guest("h")?.codes).toEqual([]);
  });
});
