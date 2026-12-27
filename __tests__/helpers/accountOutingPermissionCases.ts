import { describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { londonDateTimeInputFromIso } from "@/lib/planIntake";
import type { OutingView } from "@/lib/hostedOutings.server";

type Boundaries = {
  actors: { ALICE: string; BOB: string; BEARER_ALICE: string; BEARER_BOB: string; BEARER_CAROL: string };
  truth(statement: string): string;
  attemptAsRole(role: "anon" | "authenticated", sub: string | null, statement: string): { ok: boolean };
  request(path: string, options?: { bearer?: string; body?: Record<string, unknown> }): Request;
};

export function accountOutingPermissionCases({ actors, request, truth, attemptAsRole }: Boundaries) {
  describe("account outings", () => {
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
