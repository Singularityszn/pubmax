import { describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { londonDateTimeInputFromIso } from "@/lib/planIntake";
import type { OutingView } from "@/lib/hostedOutings.server";

type Boundaries = {
  actors: { ALICE: string; BOB: string; BEARER_ALICE: string; BEARER_BOB: string; BEARER_CAROL: string; BEARER_DAVE: string };
  truth(statement: string): string;
  attemptAsRole(role: "anon" | "authenticated", sub: string | null, statement: string): { ok: boolean };
  request(path: string, options?: { bearer?: string; body?: Record<string, unknown> }): Request;
};

export function accountOutingPermissionCases({ actors, request, truth, attemptAsRole }: Boundaries) {
  describe("account outings", () => {
    it("splits a voluntary pot, counts only current host confirmations and keeps entry free", async () => {
      vi.stubEnv("PUBMAX_HOSTED_OUTINGS", "1");
      const { POST } = await import("@/app/api/vibes/nights/route");
      const { BEARER_ALICE: host, BEARER_BOB: bob, BEARER_CAROL: carol, BEARER_DAVE: dave } = actors;
      const post = (bearer: string | undefined, body: Record<string, unknown>) =>
        POST(request("/api/vibes/nights", { bearer, body }));
      try {
        const created = await post(host, { kind: "create", nonce: randomUUID(), fields: {
          title: "Walk", organiser: "Club", visibility: "private", format: "walk", capacity: 4, weeks: 1,
          hideGuests: true, start: londonDateTimeInputFromIso(new Date(Date.now() + 2400000).toISOString()),
          finish: "", fallback: "", after: "", meetingPoint: "Gate", question: "", targetPence: 501,
        } });
        expect(created.status).toBe(200);
        const { id, invitation } = await created.json() as OutingView;
        const run = (who: string | undefined, action: Record<string, unknown>) =>
          post(who, { kind: "event", id, invitation, action });
        const read = async (who: string) => (await run(who, { type: "read" })).json() as Promise<OutingView>;
        const pot = async (who: string) => (await read(who)).activities!.member!.voluntary!;
        const act = (who: string | undefined, input: Record<string, unknown>) => run(who, { type: "activity", input });
        const report = { type: "reportPayment", amountPence: 251 };
        expect((await act(undefined, report)).status).toBe(401);
        expect((await act(host, report)).ok).toBe(false);
        for (const who of [bob, carol, dave]) {
          await run(who, { type: "register", names: [who === bob ? "Bob" : "Guest"], standby: false });
          expect((await act(who, report)).ok).toBe(false);
          const party = (await read(host)).roster!.parties.find(p => p.status === "pending")!;
          expect((await run(host, { type: "approve", id: party.id })).ok).toBe(true);
        }
        const code = (await read(dave)).me!.codes[0];
        expect(code).toBeTruthy();
        for (const who of [carol, bob]) expect((await act(who, { type: "volunteer" })).ok).toBe(true);
        expect((await pot(bob)).suggestion).toBe(251);
        expect((await pot(carol)).suggestion).toBe(250);
        expect((await act(bob, report)).ok).toBe(true);
        const pending = async () => (await read(host)).activities!.host!.payments[0]!;
        const stale = { type: "confirmPayment", id: (await pending()).id, amountPence: 251 };
        expect((await act(carol, stale)).ok).toBe(false);
        expect((await act(dave, { type: "withdrawContribution", id: stale.id })).ok).toBe(false);
        expect((await read(carol)).activities!.host).toBeNull();
        expect((await pot(carol)).totals?.remainingPence).toBe(501);
        expect((await act(bob, { type: "withdrawContribution", id: stale.id })).ok).toBe(true);
        expect(await pending()).toBeUndefined();
        expect((await act(bob, report)).ok).toBe(true);
        expect((await act(host, stale)).ok).toBe(false);
        expect((await act(bob, { type: "withdrawContribution", id: stale.id })).ok).toBe(false);
        const confirm = { ...stale, id: (await pending()).id };
        expect((await act(host, { ...confirm, amountPence: 250 })).ok).toBe(false);
        for (const attempt of [1, 2]) {
          expect((await act(host, confirm)).ok, "confirmation " + attempt).toBe(true);
          expect((await pot(bob)).totals).toEqual({ confirmedPence: 251, remainingPence: 250, excessPence: 0 });
        }
        expect((await act(bob, { type: "withdrawContribution", id: confirm.id })).ok).toBe(false);
        expect((await act(carol, { ...report, amountPence: 250 })).ok).toBe(true);
        expect((await act(host, { ...confirm, id: (await pending()).id, amountPence: 250 })).ok).toBe(true);
        expect((await pot(host)).totals).toEqual({ confirmedPence: 501, remainingPence: 0, excessPence: 0 });
        expect((await read(dave)).me?.codes).toEqual([code]);
        expect((await run(bob, { type: "forget" })).ok).toBe(true);
        expect((await pot(host)).totals?.confirmedPence).toBe(501);
        for (const type of ["cancel", "forget"]) await run(host, { type });
      } finally { vi.unstubAllEnvs(); }
    });

    it("checks live blocks before offering a group and shares only consenting organisers' public dates", async () => {
      vi.stubEnv("PUBMAX_HOSTED_OUTINGS", "1");
      const { POST } = await import("@/app/api/vibes/nights/route");
      const { BEARER_ALICE: alice, BEARER_BOB: bob, BEARER_CAROL: carol } = actors;
      const post = (bearer: string | undefined, body: Record<string, unknown>) =>
        POST(request("/api/vibes/nights", { bearer, body }));
      const create = async (user: string, title: string, visibility = "public") =>
        (await post(user, { kind: "create", nonce: randomUUID(), fields: {
          title, organiser: title, visibility, format: "walk", capacity: 5, weeks: 1, hideGuests: true,
          start: londonDateTimeInputFromIso(new Date(Date.now() + 3600000).toISOString()),
          finish: "", fallback: "", after: "", meetingPoint: "Hidden gate", question: "", targetPence: 0,
        } })).json() as Promise<OutingView>;
      try {
        const { id, club } = await create(alice, "Club");
        const act = (who: string, action: Record<string, unknown>) =>
          post(who, { kind: "event", id, invitation: "", action });
        const host = async () => (await act(alice, { type: "read" })).json() as Promise<OutingView>;
        for (const user of [carol, bob]) {
          await act(user, { type: "register", names: [user === carol ? "C" : "B"], standby: false });
          const party = (await host()).roster!.parties.find(p => p.status === "pending")!;
          await act(alice, { type: "approve", id: party.id });
        }
        for (const user of [alice, carol]) await act(user, { type: "activity", input: { type: "optIn",
          interests: [], excluded: [], accessibilityRequired: false, weatherShelterRequired: false, zeroProof: false } });
        expect((await host()).activities?.host?.candidates).toEqual([]);
        const candidates = (await host()).roster!.parties.filter(p => p.owner || p.names?.includes("C")).map(p => p.id);
        expect(candidates).toHaveLength(2);
        expect((await act(alice, { type: "activity", input: { type: "offer", candidates } })).ok).toBe(false);
        const guest = (await host()).roster!.parties.find(p => p.names?.includes("B"))!;
        const grant = { kind: "publisher", club, id, member: guest.id };
        expect((await post(carol, grant)).ok).toBe(false);
        expect((await post(alice, grant)).ok).toBe(true);
        const second = await create(bob, "Guest walk");
        const hidden = await create(bob, "Hidden walk", "private");
        const page = async () => (await post(undefined, { kind: "home", club })).json();
        expect((await page()).publicDates).toHaveLength(1);
        const { publishers } = await (await post(alice, { kind: "home", club })).json();
        expect((await post(bob, { kind: "publish", club, enabled: true })).ok).toBe(true);
        const result = await page();
        expect(result.publicDates).toHaveLength(2);
        expect(JSON.stringify(result)).not.toMatch(/Hidden|member|publishers|subscriptionId/);
        expect((await post(alice, { kind: "revokePublisher", club, publisher: publishers[0].id })).ok).toBe(true);
        expect((await post(bob, { kind: "publish", club, enabled: true })).ok).toBe(false);
        expect((await page()).publicDates).toHaveLength(1);
        expect((await post(alice, grant)).ok).toBe(true);
        expect((await post(bob, { kind: "publish", club, enabled: true })).ok).toBe(true);
        expect((await act(bob, { type: "withdraw" })).ok).toBe(true);
        expect((await page()).publicDates).toHaveLength(1);
        expect((await post(bob, { kind: "publish", club, enabled: true })).ok).toBe(false);
        for (const eventId of [id, second.id, hidden.id]) {
          for (const type of ["cancel", "forget"]) {
            expect((await post(eventId === id ? alice : bob, {
              kind: "event", id: eventId, invitation: "", action: { type },
            })).ok).toBe(true);
          }
        }
      } finally { vi.unstubAllEnvs(); }
    });
    it("counts returning leads on the first scan and never shows the host's totals to a guest", async () => {
      vi.stubEnv("PUBMAX_HOSTED_OUTINGS", "1");
      const { POST } = await import("@/app/api/vibes/nights/route");
      const { BEARER_ALICE: host, BEARER_BOB: guest, BEARER_CAROL: other } = actors;
      const post = (bearer: string, body: Record<string, unknown>) => POST(request("/api/vibes/nights", { bearer, body }));
      const now = Date.now();
      const clock = vi.spyOn(Date, "now");
      try {
        for (const week of [0, 1]) {
          clock.mockReturnValue(now + week * 7 * 86400000);
          const creation = await post(host, { kind: "create", nonce: randomUUID(), fields: {
            title: "Sunday walk", organiser: "Walking club", visibility: "public", format: "walk", capacity: 4, weeks: 1,
            hideGuests: true, start: londonDateTimeInputFromIso(new Date(Date.now() + 2400000).toISOString()),
            finish: "", fallback: "", after: "", meetingPoint: "Private", question: "", targetPence: 0,
          } });
          const { id, date } = await creation.json() as OutingView;
          const run = async (user: string, action: Record<string, unknown>) =>
            (await post(user, { kind: "event", id, invitation: "", action })).json() as Promise<OutingView>;
          const join = { type: "register", names: ["Pat"], standby: false, source: "link" };
          await run(guest, join);
          await run(guest, { ...join, source: "page" });
          const party = (await run(host, { type: "read" })).roster!.parties.find(p => !p.owner)!;
          await run(host, { type: "approve", id: party.id });
          await run(other, { ...join, source: "page" });
          await run(other, { type: "withdraw" });
          const code = (await run(guest, { type: "read" })).me!.codes[0];
          const scan = { type: "scan", code, start: date.start };
          const first = await run(host, scan);
          expect(first.result).toBe("attended");
          expect(first.roster!.returning).toBe(week);
          expect(first.roster!.sources).toEqual([
            { source: "link", replies: 1, confirmed: 1, arrivals: 1, returning: week },
            { source: "page", replies: 0, confirmed: 0, arrivals: 0, returning: 0 },
            { source: "embed", replies: 0, confirmed: 0, arrivals: 0, returning: 0 },
          ]);
          expect((await run(host, scan)).roster!.totals.arrived).toBe(1);
          expect((await run(other, { type: "read" })).roster).toBeNull();
        }
      } finally {
        clock.mockRestore();
        vi.unstubAllEnvs();
      }
    });
    it("keeps a private party on one account, serialises the last seats and revokes door access", async () => {
      vi.stubEnv("PUBMAX_HOSTED_OUTINGS", "1");
      const { POST } = await import("@/app/api/vibes/nights/route");
      const post = (bearer: string | undefined, body: Record<string, unknown>) =>
        POST(request("/api/vibes/nights", { bearer, body }));
      const { BEARER_ALICE: alice, BEARER_BOB: bob, BEARER_CAROL: carol } = actors;
      const create = {
        kind: "create", nonce: randomUUID(), fields: {
          title: "Club walk", organiser: "London", visibility: "private", format: "walk", capacity: 4, weeks: 1,
          hideGuests: true, start: londonDateTimeInputFromIso(new Date(Date.now() + 2_400_000).toISOString()),
          finish: "", fallback: "", after: "", meetingPoint: "Private meeting point", question: "", targetPence: 0,
        },
      };
      try {
        expect((await post(undefined, create)).status).toBe(401);
        const created = await post(alice, create);
        expect(created.status).toBe(200);
        expect(created.headers.get("set-cookie")).toBeNull();
        const { id, invitation } = await created.json() as OutingView;
        expect((await (await post(alice, create)).json()).id).toBe(id);
        const run = (user: string, action: Record<string, unknown>, key = invitation) =>
          post(user, { kind: "event", id, invitation: key, action });
        const read = async (user: string) => (await run(user, { type: "read" }, "")).json() as Promise<OutingView>;
        expect((await run(carol, { type: "read" }, "")).status).toBe(404);
        for (const user of [bob, carol]) {
          const r = await run(user, { type: "register", names: ["Guest", "Two", "Three"], standby: true });
          expect(await r.json()).toMatchObject({ me: { status: "pending" }, roster: null, details: null });
        }
        const before = (await read(alice)).roster!;
        expect(JSON.stringify(before)).not.toContain(actors.BOB);
        const pending = before.parties.filter(p => p.status === "pending");
        expect(pending).toHaveLength(2);
        const approvals = await Promise.all(pending.map(p => run(alice, { type: "approve", id: p.id })));
        expect(approvals.every(r => r.ok || r.status === 409)).toBe(true);
        const roster = (await read(alice)).roster!;
        expect(roster.totals.confirmed).toBe(4);
        const winner = roster.parties.find(p => !p.owner && p.status === "confirmed")!.id;
        const guest = winner === pending[0]!.id ? bob : carol;
        const other = guest === bob ? carol : bob;
        expect((await read(other)).details).toBeNull();
        expect((await run(other, { type: "staff", id: winner, enabled: true })).ok).toBe(false);
        const code = (await read(guest)).me!.codes[0];
        const scan = { type: "scan", code, start: (await read(guest)).date.start };
        expect((await run(alice, { type: "staff", id: winner, enabled: true })).ok).toBe(true);
        expect(await (await run(guest, scan)).json()).toMatchObject({ result: "attended" });
        expect(await (await run(alice, scan)).json()).toMatchObject({ result: "used" });
        await run(alice, { type: "staff", id: winner, enabled: false });
        expect((await run(guest, scan)).ok).toBe(false);
        expect(await (await run(guest, { type: "forget" })).json()).toEqual({ removed: true });
        expect((await run(guest, { type: "read" }, "")).status).toBe(404);
        expect((await read(alice)).roster!.totals.remaining).toBe(0);
        expect((await run(other, { type: "withdraw" })).ok).toBe(true);
        expect((await run(other, { type: "read" }, "")).status).toBe(404);
        expect((await (await post(other, { kind: "home" })).json()).mine).toEqual([]);
        expect((await run(other, { type: "forget" }, "")).ok).toBe(true);
        expect((await run(alice, { type: "forget" })).ok).toBe(false);
        expect((await run(alice, { type: "cancel" })).ok).toBe(true);
        expect((await run(alice, { type: "forget" })).ok).toBe(true);
        expect((await run(alice, { type: "read" })).status).toBe(404);
        for (const [role, sub] of [["anon", null], ["authenticated", actors.ALICE], ["authenticated", actors.BOB]] as const) {
          expect(attemptAsRole(role, sub, "select * from pubmax_private.outing_guests").ok).toBe(false);
          expect(attemptAsRole(role, sub, "select public.outing_store('purge')").ok).toBe(false);
        }
        expect(truth("select count(*) from pubmax_private.outing_guests where member_id='" + winner + "'")).toBe("0");
      } finally { vi.unstubAllEnvs(); }
    });
  });
}
