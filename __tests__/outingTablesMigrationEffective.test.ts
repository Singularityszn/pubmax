import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createOutings } from "@/lib/hostedOutings.server";
import { londonDateTimeInputFromIso } from "@/lib/planIntake";
import { postgresSkipReason, startMigratedPostgres, type PostgresSession } from "./helpers/postgres";

const migration = "20261227190000_0340_outing_tables";
const host = randomUUID();
const operator = randomUUID();
const other = randomUUID();
const pub = "venue-1f5ygjb";
const room = randomUUID();
const garden = randomUUID();
const start = londonDateTimeInputFromIso(new Date(Date.now() + 86400000).toISOString())!;
const sql = (data: unknown) => JSON.stringify(data).replaceAll("'", "''");
const command = (op: string, actor: string, data: object) =>
  `set role service_role; select public.outing_table('${op}','${actor}',array['${pub}'],'${sql(data)}')`;

describe.skipIf(postgresSkipReason())("Hosted tables (0340)", () => {
  let pg: PostgresSession;
  beforeAll(async () => { pg = await startMigratedPostgres({ label: "outing-tables" }); });
  afterAll(() => pg?.stop());

  it("keeps operator decisions behind the service and rolls back without deleting dates", () => {
    const installed = "select to_regprocedure('public.outing_table(text,uuid,text[],jsonb)') is not null";
    expect(pg.sql(installed)).toBe("t");
    for (const role of ["anon", "authenticated"]) {
      pg.expectRefusal(`set role ${role}; select public.outing_table('list','${operator}',array['${pub}'],'{}')`);
    }
    pg.applyFile("supabase/migrations/rollback/" + migration + "_rollback.sql");
    expect(pg.sql(installed)).toBe("f");
    pg.applyFile("supabase/migrations/" + migration + ".sql");
    expect(pg.sql(installed)).toBe("t");
  });

  it("serialises two outings, rejects stale replies and releases space when a date moves", async () => {
    pg.sql(`insert into auth.users(id) values ('${host}'),('${operator}'),('${other}');
      insert into public.venue_operators(account_id,venue_id,verification_state,evidence_kind)
      values ('${operator}','${pub}','verified','phone'), ('${other}','${pub}','pending','phone');
      insert into public.venue_areas(id,venue_id,name,seats)
      values ('${room}','${pub}','Room',10), ('${garden}','${pub}','Garden',8)`);
    const create = () => {
      const store = createOutings(Date.now);
      const { id } = store.create(randomUUID(), { title: "Private dinner", organiser: "Private host", start, finish: "",
        meetingPoint: "Private instructions", format: "dinner", visibility: "private", fallback: "", hideGuests: true,
        after: "", capacity: 8, weeks: 1, targetPence: 0, question: "", table: true, tableVenue: pub }, "create")!;
      pg.sql(`set role service_role; select public.outing_store('create','${host}',
        '${sql({ dates: store.snapshot(), nonce: randomUUID() })}')`);
      return id;
    };
    const a = create();
    const b = create();
    const request = (id: string) => ({ id, revision: 0 });
    expect(pg.sql(command("request", other, request(a)))).toBe("false");
    for (const id of [a, b, a]) expect(pg.sql(command("request", host, request(id)))).toBe("true");
    const list = () => JSON.parse(pg.sql(command("list", operator, {}))) as { id: string; status: string; revision: number }[];
    expect(pg.sql(command("list", other, {}))).toBe("");
    const rows = list();
    expect(rows).toHaveLength(2);
    expect(JSON.stringify(rows)).not.toMatch(/private|instructions/i);
    const hold = (id: string, revision = 1, areaId = room, partySize = 8) => ({ id, revision, areaId, partySize });
    expect(pg.sql(command("hold", other, hold(rows[0]!.id)))).toBe("false");
    const race = await pg.concurrentResults(rows.map(r => command("hold", operator, hold(r.id))));
    expect(race.sort()).toEqual(["false", "true"]);
    const winner = list().find(row => row.status === "held")!.id;
    const loser = list().find(row => row.status === "sent")!.id;
    expect(pg.sql(command("accepted", operator, { id: winner, revision: 1 }))).toBe("false");
    expect(pg.sql(command("accepted", operator, { id: winner, revision: 2 }))).toBe("true");
    const ordinary = randomUUID();
    pg.sql(`insert into public.table_requests(id,requester_user_id,venue_id,requester_name,party_size,requested_date,
      requested_time,contact_kind,contact_value,delivery,delivered_at,outcome,outcome_at)
      values ('${ordinary}','${other}','${pub}','Test',6,'${start.slice(0, 10)}','${start.slice(11)}',
      'email','local@example.test','emailed',now(),'accepted',now())`);
    const allocate = (area: string, revision = 0) => pg.sql(`select count(*) from public.hold_table_request(
      '${ordinary}',array['${pub}'],null,'${area}',${revision},'${operator}')`);
    expect(allocate(room)).toBe("0");
    expect(allocate(garden)).toBe("1");
    expect(pg.sql(command("hold", operator, hold(winner, 3, garden, 6)))).toBe("false");
    pg.sql(`select public.hold_table_request('${ordinary}',array['${pub}'],'${garden}',null,1,'${operator}')`);
    expect(pg.sql(command("hold", operator, hold(winner, 3, garden, 6)))).toBe("true");
    expect(pg.sql(command("hold", operator, hold(loser)))).toBe("true");
    expect(pg.sql(command("hold", operator, hold(winner, 4, room, 6)))).toBe("false");
    expect(pg.sql(command("cancelled", operator, { id: loser, revision: 2 }))).toBe("true");
    expect(list()).toEqual([expect.objectContaining({ id: winner, status: "accepted", size: 6, area: garden })]);
    // The room's previous guests left during the stay, before the group needed to move.
    pg.sql(`update public.table_requests set
      requested_date=((now()-interval '4 hours') at time zone 'Europe/London')::date,
      requested_time=((now()-interval '4 hours') at time zone 'Europe/London')::time where id='${ordinary}'`);
    expect(allocate(room, 2)).toBe("1");
    const booking = JSON.parse(pg.sql(`select json_build_object('id',id,'version',revision)
      from pubmax_private.outing_dates where table_id='${winner}'`)) as { id: string; version: number };
    const read = (version: number) => JSON.parse(pg.sql(command("read", host, { id: booking.id, version })));
    expect(read(booking.version)).toMatchObject({ status: "accepted", secured: true });
    pg.sql(`select public.set_venue_area_state('${garden}',array['${pub}'],'free',0,'full');
      update pubmax_private.outing_dates set starts_at=now()-interval '5 hours' where table_id='${winner}'`);
    expect(read(booking.version)).toMatchObject({ status: "accepted", secured: false });
    pg.sql(`select public.set_venue_area_state('${garden}',array['${pub}'],'full',1,'free')`);
    expect(read(booking.version)).toMatchObject({ status: "accepted", secured: true });
    pg.sql(`select public.set_venue_area_state('${garden}',array['${pub}'],'free',2,'full')`);
    const move = hold(winner, 4, room, 6);
    expect(pg.sql(command("hold", other, move))).toBe("false");
    expect(pg.sql(command("hold", operator, move))).toBe("true");
    expect(read(booking.version + 1)).toMatchObject({ status: "accepted", secured: true, area: room });
    expect(pg.sql(command("hold", operator, hold(winner, 5, garden, 6)))).toBe("false");
    pg.sql(`update pubmax_private.outing_dates set info=jsonb_set(info,'{date,meetingPoint}','"Moved"')`);
    expect(list()).toEqual([]);
    const next = create();
    expect(pg.sql(command("request", host, request(next)))).toBe("true");
    const sent = list()[0]!;
    expect(pg.sql(command("hold", operator, hold(sent.id)))).toBe("true");
    pg.sql(`update pubmax_private.outing_dates set starts_at=now()-interval '1 minute' where id='${next}'`);
    expect(list()).toEqual([]);
    expect(pg.sql(command("accepted", operator, { id: sent.id, revision: 2 }))).toBe("false");
    expect(JSON.parse(pg.sql(command("read", host, { id: next, version: 2 })))).toMatchObject({
      status: "expired", secured: false,
    });
  });
});
