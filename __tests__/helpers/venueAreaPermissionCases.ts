import { describe, expect, it, vi } from "vitest";

import { randomUUID } from "node:crypto";
import { londonDateTimeInputFromIso } from "@/lib/planIntake";
import type { OutingView } from "@/lib/hostedOutings.server";
import { londonClockInstant } from "@/lib/londonWallTime";
import { screeningStartsAt } from "@/lib/sport/matchDay";

type Actors = { ALICE: string; BOB: string; CAROL: string; BEARER_ALICE: string; BEARER_BOB: string; BEARER_CAROL: string };
type Dependencies = {
  actors: Actors;
  truth(statement: string): string;
  attemptAsRole(role: "anon" | "authenticated", sub: string | null, statement: string): { ok: boolean; err: string };
  request(path: string, options?: { bearer?: string; body?: Record<string, unknown>; method?: string }): Request;
  reloadSchema(): Promise<void>;
};

const PUB = "venue-1f5ygjb";
const OTHER_PUB = "venue-xjf3n0";
const PLAN = "e3300000-0000-4000-8000-000000000001";
const DRAFT_PLAN = "e3300000-0000-4000-8000-000000000002";
const LATER_PLAN = "e3300000-0000-4000-8000-000000000003";
const SOLO_PLAN = "e3300000-0000-4000-8000-000000000004";
const AREA = "a3310000-0000-4000-8000-000000000001";
const THEIR_AREA = "a3310000-0000-4000-8000-000000000002";
const TABLE = "f3310000-0000-4000-8000-000000000001";
const LUNCH_TABLE = "f3310000-0000-4000-8000-000000000002";
const WAITING_TABLE = "f3310000-0000-4000-8000-000000000003";

/** Alice runs the pub. Bob has asked to and nobody has said yes. Carol is any other account. */
export function venueAreaPermissionCases({ actors, truth, attemptAsRole, request, reloadSchema }: Dependencies): void {
  const { ALICE, BOB, CAROL } = actors;
  const strangers = [undefined, actors.BEARER_BOB, actors.BEARER_CAROL] as const;
  const refused = (bearer: string | undefined) => (bearer ? 403 : 401);

  describe("a pub's areas, held tables and who is coming tonight: its verified operator only", () => {
    it("seeds the operator, a waiting claim and tonight's Plans", () => {
      truth(`insert into public.venue_operators (account_id, venue_id, verification_state, evidence_kind, reviewed_at) values
        ('${ALICE}', '${PUB}', 'verified', 'phone', now()), ('${BOB}', '${PUB}', 'pending', 'phone', null)`);
      truth(`insert into public.plans (id, title, start_time, status, route_revision, owner_user_id) values
        ('${PLAN}', 'Zed secret birthday', now(), 'ready', 1, '${CAROL}'),
        ('${DRAFT_PLAN}', 'Zed draft', now(), 'draft', 1, '${CAROL}'),
        ('${LATER_PLAN}', 'Zed next week', now() + interval '7 days', 'ready', 1, '${CAROL}'),
        ('${SOLO_PLAN}', 'Zed alone', now(), 'ready', 1, '${CAROL}')`);
      truth(`insert into public.plan_stops (plan_id, venue_id, venue_name, position) values
        ('${PLAN}', '${OTHER_PUB}', 'Zed first stop', 0), ('${PLAN}', '${PUB}', 'Venue One', 1),
        ('${DRAFT_PLAN}', '${PUB}', 'Venue One', 0), ('${LATER_PLAN}', '${PUB}', 'Venue One', 0),
        ('${SOLO_PLAN}', '${PUB}', 'Venue One', 0)`);
      truth(`insert into public.plan_crew_members (plan_id, name, token_hash, user_id, status, membership_revoked_at) values
        ('${PLAN}', 'Zed host', repeat('a', 63) || '1', '${CAROL}', 'in', null),
        ('${PLAN}', 'Zed friend', repeat('a', 63) || '2', null, 'in', null),
        ('${PLAN}', 'Zed gone', repeat('a', 63) || '3', null, 'in', now()),
        ('${DRAFT_PLAN}', 'Zed drafter', repeat('a', 63) || '4', null, 'in', null),
        ('${LATER_PLAN}', 'Zed later', repeat('a', 63) || '5', null, 'in', null),
        ('${SOLO_PLAN}', 'Zed alone', repeat('a', 63) || '6', '${CAROL}', 'in', null)`);
    });

    it("gives browser roles nothing on the table or its functions", () => {
      for (const sub of [null, ALICE, CAROL]) {
        const role = sub ? "authenticated" : "anon";
        expect(truth(`select has_table_privilege('${role}','public.venue_areas','SELECT,INSERT,UPDATE,DELETE')::text`)).toBe("false");
        for (const statement of [
          "select count(*) from public.venue_areas",
          "select count(*) from pubmax_private.table_service",
          "select count(*) from pubmax_private.table_request_attempts",
          `select pubmax_private.table_operator(array['${PUB}'],'${ALICE}')`,
          `select pubmax_private.table_requests_open(array['${PUB}'])`,
          "select count(*) from pubmax_private.walk_ins",
          `select count(*) from public.answer_table_request(gen_random_uuid(),array['${PUB}'],null,'accepted',0,'${ALICE}')`,
          `select count(*) from public.hold_table_request(gen_random_uuid(),array['${PUB}'],null,null,0,'${ALICE}')`,
          `select public.table_service(array['${PUB}'],'{"type":"read"}')`,
          `select public.table_service(array['${PUB}'],'{"type":"delivery","limit":3}')`,
          `select public.table_service(array['${PUB}'],'{"type":"bind","id":"${TABLE}"}')`,
          `select count(*) from public.add_venue_area('${PUB}', array['${PUB}'], 'Mine', null)`,
          `select count(*) from public.set_venue_area_state(gen_random_uuid(), array['${PUB}'], 'free', 0, 'full')`,
        ]) {
          const result = attemptAsRole(role, sub, statement);
          expect(result.ok).toBe(false);
          expect(result.err).toMatch(/permission denied/i);
        }
      }
    });

    it("lets only the verified operator name, set and remove an area through the route", async () => {
      const { GET, POST, PATCH, DELETE } = await import("@/app/api/business/areas/route");
      const url = `/api/business/areas?venueId=${PUB}`;
      const added = await POST(request("/api/business/areas", { bearer: actors.BEARER_ALICE, body: { venueId: PUB, name: "The snug", seats: 12 } }));
      expect(added.status).toBe(201);
      const { area } = await added.json() as { area: { id: string; state: string; revision: number } };
      expect(area).toMatchObject({ state: "free", revision: 0 });
      const tap = { venueId: PUB, id: area.id, from: "free", revision: 0, to: "held" };

      for (const bearer of strangers) {
        expect((await GET(request(url, { bearer }))).status).toBe(refused(bearer));
        expect((await POST(request("/api/business/areas", { bearer, body: { venueId: PUB, name: "Theirs" } }))).status).toBe(refused(bearer));
        expect((await PATCH(request("/api/business/areas", { bearer, method: "PATCH", body: tap }))).status).toBe(refused(bearer));
        expect((await DELETE(request("/api/business/areas", { bearer, method: "DELETE", body: { venueId: PUB, id: area.id } }))).status).toBe(refused(bearer));
      }
      // Alice runs this pub and no other: her area's id does not open a pub she does not run.
      expect((await PATCH(request("/api/business/areas", { bearer: actors.BEARER_ALICE, method: "PATCH", body: { ...tap, venueId: OTHER_PUB } }))).status).toBe(403);
      expect(truth(`select name || ':' || state || ':' || revision from public.venue_areas where venue_id = '${PUB}'`)).toBe("The snug:free:0");

      expect((await PATCH(request("/api/business/areas", { bearer: actors.BEARER_ALICE, method: "PATCH", body: tap }))).status).toBe(200);
      // The second member of staff still holds the old state: their tap changes nothing.
      expect((await PATCH(request("/api/business/areas", { bearer: actors.BEARER_ALICE, method: "PATCH", body: { ...tap, to: "full" } }))).status).toBe(409);
      const listed = await (await GET(request(url, { bearer: actors.BEARER_ALICE }))).json() as { status: string; areas: unknown[] };
      expect(listed.status).toBe("ready");
      expect(listed.areas).toEqual([expect.objectContaining({ id: area.id, name: "The snug", seats: 12, state: "held", revision: 1 })]);
      expect((await POST(request("/api/business/areas", { bearer: actors.BEARER_ALICE, body: { venueId: PUB, name: "the SNUG" } }))).status).toBe(409);
      const removed = await DELETE(request("/api/business/areas", { bearer: actors.BEARER_ALICE, method: "DELETE", body: { venueId: PUB, id: area.id } }));
      expect(await removed.json()).toEqual({ removed: true });
      expect(truth(`select count(*) from public.venue_areas where venue_id = '${PUB}'`)).toBe("0");
    });

    it("tells the operator a head count and a time for tonight's Plan, and nothing that says who", async () => {
      const { GET } = await import("@/app/api/business/tonight/route");
      const url = `/api/business/tonight?venueId=${PUB}`;
      for (const bearer of strangers) expect((await GET(request(url, { bearer }))).status).toBe(refused(bearer));
      const response = await GET(request(url, { bearer: actors.BEARER_ALICE }));
      expect(response.status).toBe(200);
      const text = await response.text();
      const startsAt = Date.parse(truth(`select start_time from public.plans where id = '${PLAN}'`));
      const quarter = 15 * 60_000;
      const startsAbout = new Date(Math.floor(startsAt / quarter) * quarter).toISOString();
      const { plans } = JSON.parse(text) as { plans: { people: number; startsAbout: string; first: boolean }[] };
      // Two live seats at a later stop. The draft and the Plan of one person start at the same moment and are not there.
      expect(plans.filter((plan) => plan.startsAbout === startsAbout)).toEqual([{ people: 2, startsAbout, first: false }]);
      // Next week's Plan is not tonight. Other cases in this file seed Plans of their own at this pub.
      expect(plans.every((plan) => Date.parse(plan.startsAbout) < startsAt + 86_400_000)).toBe(true);
      for (const plan of plans) {
        expect(Object.keys(plan).sort()).toEqual(["first", "people", "startsAbout"]);
        // No exact start and no stop number: either would be the same on every pub's list for one Plan.
        expect(Date.parse(plan.startsAbout) % quarter).toBe(0);
        expect(plan.people).toBeGreaterThanOrEqual(2);
      }
      expect(text).not.toMatch(/zed|alice|venue|e3300000|c5000000/i);
    });

    it("lets only the verified operator keep one of its own areas for a table it said yes to", async () => {
      const { PATCH } = await import("@/app/api/business/holds/route");
      const { GET } = await import("@/app/api/table-requests/route");
      truth(`insert into public.venue_areas (id, venue_id, name) values ('${AREA}', '${PUB}', 'Hold room'), ('${THEIR_AREA}', '${OTHER_PUB}', 'Their room')`);
      const today = truth("select ((now() at time zone 'Europe/London')::date)::text");
      truth(`insert into public.table_requests (id, requester_user_id, venue_id, requester_name, party_size, requested_date,
        requested_time, contact_kind, contact_value, delivery, delivered_at, outcome, outcome_at) values
        ('${TABLE}', '${CAROL}', '${PUB}', 'Zed', 6, '${today}', '20:00', 'email', 'zed@example.test', 'emailed', now(), 'accepted', now()),
        ('${LUNCH_TABLE}', '${CAROL}', '${PUB}', 'Zed at lunch', 6, '${today}', '12:30', 'email', 'zed@example.test', 'emailed', now(), 'accepted', now())`);
      // A screening as the route publishes one: kick-off at 8pm tonight, in the words a pub page shows.
      const kickOff = screeningStartsAt(londonClockInstant(today, "20:00")!);
      truth(`insert into public.operator_proposals (venue_id, account_id, type, status, payload) values ('${PUB}', '${ALICE}', 'event', 'accepted',
        jsonb_build_object('screening', 'matrix-fixture', 'title', 'Showing Home v Away', 'startsAt', '${kickOff}', 'onDate', '${today}'))`);
      const hold = (bearer: string | undefined, body: Record<string, unknown>) =>
        PATCH(request("/api/business/holds", { bearer, method: "PATCH", body: { venueId: PUB, id: TABLE, from: null, to: AREA, ...body } }));
      const kept = () => truth(`select coalesce(area_id::text, '') from public.table_requests where id = '${TABLE}'`);
      const listed = async (id = TABLE) => (await (await GET(request(`/api/table-requests?venueId=${PUB}`, { bearer: actors.BEARER_ALICE }))).json() as
        { requests: Record<string, unknown>[] }).requests.find((row) => row.id === id)!;

      for (const bearer of strangers) expect((await hold(bearer, {})).status).toBe(refused(bearer));
      // Her request's id does not open a pub she does not run, and another pub's area is not hers to keep.
      expect((await hold(actors.BEARER_ALICE, { venueId: OTHER_PUB })).status).toBe(403);
      expect((await hold(actors.BEARER_ALICE, { to: THEIR_AREA })).status).toBe(409);
      expect(kept()).toBe("");

      const held = await hold(actors.BEARER_ALICE, {});
      expect(held.status).toBe(200);
      expect(await held.json()).toEqual({ areaId: AREA });
      // The second member of staff still sees no area: their tap changes nothing.
      expect((await hold(actors.BEARER_ALICE, {})).status).toBe(409);
      expect(await listed()).toMatchObject({ name: "Zed", areaId: AREA, fixture: "Showing Home v Away" });
      // The lunch table has left before kick-off, so it is not a match table.
      expect(await listed(LUNCH_TABLE)).toMatchObject({ name: "Zed at lunch", fixture: null });

      // A deploy before 0339 is applied reads requests with no area to keep.
      truth("alter table public.table_requests rename column area_id to area_id_unapplied");
      await reloadSchema();
      try {
        const early = await listed();
        expect(early).toMatchObject({ name: "Zed", outcome: "accepted" });
        expect(early).not.toHaveProperty("areaId");
      } finally {
        truth("alter table public.table_requests rename column area_id_unapplied to area_id");
        await reloadSchema();
      }
      expect((await hold(actors.BEARER_ALICE, { from: AREA, to: null })).status).toBe(409);
      expect((await hold(actors.BEARER_ALICE, { from: AREA, to: null, revision: 1 })).status).toBe(200);
      expect(kept()).toBe("");

      // A table the pub has not answered stays on the list behind any number of newer requests.
      truth(`insert into public.table_requests (id, requester_user_id, venue_id, requester_name, party_size, requested_date,
        requested_time, contact_kind, contact_value, delivery, delivered_at, created_at) values
        ('${WAITING_TABLE}', '${CAROL}', '${PUB}', 'Zed, waiting', 6, date '${today}' + 1, '21:00', 'email', 'zed@example.test', 'emailed', now(), now() - interval '2 days')`);
      truth(`insert into public.table_requests (requester_user_id, venue_id, requester_name, party_size, requested_date,
        requested_time, contact_kind, contact_value, delivery, delivered_at, outcome, outcome_at)
        select '${CAROL}', '${PUB}', 'Zed, answered', 6, '${today}', '18:00', 'email', 'zed@example.test', 'emailed', now(), 'declined', now()
        from generate_series(1, 60)`);
      expect(await listed(WAITING_TABLE)).toMatchObject({ name: "Zed, waiting", outcome: null });
      truth(`insert into public.table_requests (requester_user_id, venue_id, requester_name, party_size, requested_date,
        requested_time, contact_kind, contact_value, delivery, delivered_at)
        select '${CAROL}', '${PUB}', 'Extra waiting', 6, date '${today}' + 1, '18:00', 'email', 'extra@example.test', 'emailed', now()
        from generate_series(1, 499)`);
      try {
        expect(await listed(TABLE)).toMatchObject({ outcome: "accepted", areaId: null });
        expect(await listed(WAITING_TABLE)).toMatchObject({ outcome: null });
      } finally {
        truth(`delete from public.table_requests where venue_id='${PUB}' and requester_name='Extra waiting'`);
      }
    });

    it("keeps the waiting list with the operator and a withdrawal with the account that asked", async () => {
      const { GET, PATCH } = await import("@/app/api/table-requests/route");
      const act = (bearer: string | undefined, body: object) =>
        PATCH(request("/api/table-requests", { bearer, method: "PATCH", body: { venueId: PUB, ...body } }));
      const guest = async (bearer?: string) =>
        (await GET(request(`/api/table-requests?venueId=${PUB}&guest=1`, { bearer }))).json();
      const id = randomUUID();
      const join = { floor: { type: "join", id, size: 3 } };
      for (const bearer of strangers) expect((await act(bearer, join)).status).toBe(refused(bearer));
      expect((await act(actors.BEARER_ALICE, join)).status).toBe(200);
      expect(await guest()).toEqual({ open: false, requests: [] });
      expect(await guest(actors.BEARER_BOB)).toEqual({ open: false, requests: [] });
      const mine = await guest(actors.BEARER_CAROL);
      expect(mine.requests).toContainEqual(expect.objectContaining({ id: WAITING_TABLE, outcome: null }));
      expect(JSON.stringify(mine)).not.toMatch(/Zed|example.test|joinedAt|areaId|requester/i);
      const cancel = { withdraw: WAITING_TABLE };
      expect((await act(actors.BEARER_BOB, cancel)).status).toBe(409);
      expect((await act(actors.BEARER_CAROL, cancel)).status).toBe(200);
      expect((await act(actors.BEARER_CAROL, cancel)).status).toBe(409);
      expect((await act(actors.BEARER_ALICE, { id: LUNCH_TABLE, from: "accepted", to: "cancelled", revision: 0 })).status).toBe(200);
      expect((await act(actors.BEARER_CAROL, { withdraw: LUNCH_TABLE })).status).toBe(409);
      const latest = await guest(actors.BEARER_CAROL);
      expect(latest.requests).toContainEqual(expect.objectContaining({ id: LUNCH_TABLE, outcome: "cancelled", confirmed: false }));
      expect(JSON.stringify(latest)).not.toMatch(/Zed|example.test|joinedAt|areaId|requester/i);
      expect((await act(actors.BEARER_ALICE, { floor: { type: "leave", id, areaId: null } })).status).toBe(200);
      truth(`delete from pubmax_private.walk_ins where id='${id}'`);
    });

    it("requires an independent operator and rechecks the table on guest and host reloads", async () => {
      const { POST } = await import("@/app/api/vibes/nights/route");
      const { GET } = await import("@/app/api/business/areas/route");
      const { PATCH } = await import("@/app/api/business/holds/route");
      const { BEARER_ALICE: operator, BEARER_CAROL: host, BEARER_BOB: guest } = actors;
      const post = (bearer: string, body: Record<string, unknown>) => POST(request("/api/vibes/nights", { bearer, body }));
      const now = Date.now();
      const clock = vi.spyOn(Date, "now").mockReturnValue(now);
      vi.stubEnv("PUBMAX_HOSTED_OUTINGS", "1");
      vi.stubEnv("PUBMAX_HOSTED_TABLE_VENUES", "");
      const areaId = randomUUID();
      const creation = { kind: "create", nonce: randomUUID(), fields: {
        title: "Dinner", organiser: "Host", visibility: "private", capacity: 8, weeks: 1, format: "dinner", hideGuests: false,
        start: londonDateTimeInputFromIso(new Date(now + 7200000).toISOString()), finish: "", after: "", fallback: "By the door",
        meetingPoint: "Private instructions", question: "", targetPence: 0, table: true, tableVenue: PUB,
      } };
      try {
        expect((await post(host, creation)).ok).toBe(false);
        vi.stubEnv("PUBMAX_HOSTED_TABLE_VENUES", PUB);
        truth(`insert into public.venue_areas(id,venue_id,name,seats) values ('${areaId}','${PUB}','Dining room',6)`);
        expect((await post(operator, creation)).ok).toBe(false);
        const created = await (await post(host, creation)).json() as OutingView;
        expect(created.table?.status).toBe("unrequested");
        const { id, invitation } = created;
        const act = (who: string, action: object) => post(who, { kind: "event", id, invitation, action });
        const read = async (who: string) => (await act(who, { type: "read" })).json() as Promise<OutingView>;
        const ask = { type: "table", command: { type: "request", revision: 0 } };
        expect((await act(guest, ask)).ok).toBe(false);
        expect((await act(host, ask)).ok).toBe(true);
        expect((await act(host, ask)).ok).toBe(true);
        expect((await act(host, { type: "table", command: { type: "accepted", revision: 1 } })).ok).toBe(false);
        const inbox = async () => (await (await GET(request(`/api/business/areas?venueId=${PUB}`, { bearer: operator }))).json()).hosted;
        const rows = await inbox();
        expect(rows).toHaveLength(1);
        expect(JSON.stringify(rows)).not.toContain(id);
        const decide = (bearer: string, command: object) => PATCH(request("/api/business/holds", {
          bearer, method: "PATCH", body: { venueId: PUB, hosted: { id: rows[0].id, ...command } },
        }));
        const hold = { type: "hold", partySize: 6, areaId, revision: 1 };
        expect((await decide(guest, hold)).status).toBe(403);
        expect((await decide(operator, hold)).status).toBe(200);
        expect((await decide(operator, hold)).status).toBe(409);
        expect((await read(host)).table).toMatchObject({ status: "held", secured: false });
        const party = { type: "register", names: ["Pat", "May", "Jo", "Sam", "Lee"], standby: false };
        expect((await (await act(guest, party)).json()).result).toBe("unavailable");
        expect((await decide(operator, { type: "accepted", revision: 2 })).status).toBe(200);
        expect((await (await act(guest, party)).json()).result).toBe("pending");
        const pending = (await read(host)).roster!.parties.find(p => !p.owner)!;
        expect((await act(host, { type: "approve", id: pending.id })).ok).toBe(true);
        expect((await read(host)).roster!.totals.remaining).toBe(0);
        const early = await read(guest);
        expect(early.reveal?.status).toBe("scheduled");
        expect(early.displayed).toEqual({});
        expect(JSON.stringify(early)).not.toMatch(/Private instructions|Dining room|venue-1f5ygjb|By the door/);
        clock.mockReturnValue(now + 5400000);
        expect(await read(guest)).toMatchObject({ reveal: { status: "revealed", venueId: PUB }, details: { meetingPoint: "Private instructions" } });
        truth(`update public.venue_areas set state='full' where id='${areaId}'`);
        expect(await read(guest)).toMatchObject({ awaitingTable: true, me: { codes: [] }, details: null });
        truth(`update public.venue_areas set state='free' where id='${areaId}'`);
        vi.stubEnv("PUBMAX_HOSTED_TABLE_VENUES", "");
        expect(await read(guest)).toMatchObject({ awaitingTable: true, me: { codes: [] }, details: null });
        vi.stubEnv("PUBMAX_HOSTED_TABLE_VENUES", PUB);
        expect((await decide(operator, { type: "cancelled", revision: 3 })).status).toBe(200);
        expect(await read(guest)).toMatchObject({ awaitingTable: true, me: { status: "unavailable", codes: [] }, details: null });
        expect(await inbox()).toEqual([]);
        const again = { type: "table", command: { type: "request", revision: 4 } };
        expect((await act(host, again)).ok).toBe(true);
        expect((await act(host, { type: "table", command: { type: "withdraw", revision: 5 } })).ok).toBe(true);
        expect(await inbox()).toEqual([]);
        await act(host, { type: "cancel" });
        await act(host, { type: "forget" });
      } finally {
        clock.mockRestore();
        vi.unstubAllEnvs();
        truth(`delete from public.venue_areas where id='${areaId}'`);
      }
    });

    it("says the areas are not ready while the table is absent, as on a deploy before 0336 is applied", async () => {
      const { GET, POST } = await import("@/app/api/business/areas/route");
      truth("alter table public.venue_areas rename to venue_areas_unapplied");
      await reloadSchema();
      try {
        const read = await GET(request(`/api/business/areas?venueId=${PUB}`, { bearer: actors.BEARER_ALICE }));
        expect(read.status).toBe(200);
        expect(await read.json()).toEqual({ status: "unready", areas: [] });
        expect((await GET(request(`/api/business/areas?venueId=${PUB}`, { bearer: actors.BEARER_CAROL }))).status).toBe(403);
        expect((await POST(request("/api/business/areas", { bearer: actors.BEARER_ALICE, body: { venueId: PUB, name: "Early" } }))).status).toBe(503);
      } finally {
        truth("alter table public.venue_areas_unapplied rename to venue_areas");
        await reloadSchema();
      }
    });

    it("clears its rows", () => {
      truth(`delete from public.plans where id in ('${PLAN}', '${DRAFT_PLAN}', '${LATER_PLAN}', '${SOLO_PLAN}')`);
      truth(`delete from public.table_requests where id in ('${TABLE}', '${LUNCH_TABLE}')`);
      truth(`delete from public.venue_areas where id in ('${AREA}', '${THEIR_AREA}')`);
      truth(`delete from public.operator_proposals where payload->>'screening' = 'matrix-fixture'`);
      truth(`delete from public.venue_operators where venue_id = '${PUB}' and account_id in ('${ALICE}', '${BOB}')`);
    });
  });
}
