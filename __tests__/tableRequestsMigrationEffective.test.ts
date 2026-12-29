// Migration 0219, proved against a real PostgreSQL replay of every migration:
// the CHECKs that hold a table request to its shape (a crew of 6 to 20, one
// contact of a known kind, the delivery stamp beside its state), the refusal of
// every browser read and write, and the erasure when an account is deleted.

import { join } from "path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { keepsArea } from "@/lib/tableHolds";
import {
  TABLE_REQUEST_DELIVERIES,
  TABLE_REQUEST_OUTCOMES,
  canAnswerTableRequest,
  transitionTableRequestDelivery,
  type TableRequestDelivery,
  type TableRequestDeliveryEvent,
  type TableRequestDeliveryState,
} from "@/lib/tableRequests";

import {
  asBrowserRole,
  asServiceRole,
  postgresSkipReason,
  startMigratedPostgres,
  type PostgresSession,
} from "./helpers/postgres";

const skipReason = postgresSkipReason();

const ALICE_USER = "a1111111-1111-4111-8111-111111111111";
const BOB_USER = "b1111111-1111-4111-8111-111111111111";
const STRANGER_USER = "c1111111-1111-4111-8111-111111111111";
const VENUE = "venue-1f5ygjb";

let session: PostgresSession | null = null;

function db(): PostgresSession {
  if (!session) throw new Error("PostgreSQL table requests session did not start.");
  return session;
}

function insert(
  requester: string,
  fields: {
    party?: number;
    kind?: string;
    value?: string;
    delivery?: string;
    delivered?: boolean;
    name?: string;
  } = {},
): string {
  return `
    insert into public.table_requests
      (requester_user_id, venue_id, requester_name, party_size, requested_date, requested_time,
       note, contact_kind, contact_value, delivery, delivered_at)
    values ('${requester}', '${VENUE}', '${fields.name ?? "Sam"}', ${fields.party ?? 8},
      '2026-11-14', '19:30', null, '${fields.kind ?? "email"}', '${fields.value ?? "sam@example.com"}',
      '${fields.delivery ?? "emailed"}', ${fields.delivered === false ? "null" : "now()"})`;
}

function lastLine(said: string): string {
  return said.split("\n").pop() ?? "";
}

beforeAll(async () => {
  if (skipReason) return;
  session = await startMigratedPostgres({ label: "table-requests-0219", database: "pubmax_table_requests_0219" });
  session.sql(`insert into auth.users (id) values ('${ALICE_USER}'), ('${BOB_USER}'), ('${STRANGER_USER}');
    insert into public.venue_operators(account_id,venue_id,verification_state,evidence_kind) values
      ('${STRANGER_USER}','${VENUE}','verified','phone'),
      ('${STRANGER_USER}','table-service','verified','phone'),
      ('${STRANGER_USER}','walk-in-expiry','verified','phone')`);
}, 300_000);

afterAll(async () => {
  await session?.stop();
});

describe.skipIf(skipReason !== null)("0219 table requests", () => {
  it("takes an emailed request and a pending one from the service role", async () => {
    const emailed = await db().attempt(asServiceRole(insert(ALICE_USER)));
    expect(emailed.ok, emailed.said).toBe(true);
    const pending = await db().attempt(
      asServiceRole(insert(BOB_USER, { delivery: "pending", delivered: false, kind: "phone", value: "+447700900123", name: "Bob" })),
    );
    expect(pending.ok, pending.said).toBe(true);
  });

  it("holds a crew to 6 to 20 people", async () => {
    for (const party of [0, 5, 21, 60]) {
      const answer = await db().attempt(asServiceRole(insert(ALICE_USER, { party })));
      expect(answer.ok, `party ${party}`).toBe(false);
      expect(answer.said).toMatch(/table_requests_party_size_check/);
    }
  });

  it("holds the contact to one known kind, and the stamp to its state", async () => {
    const kind = await db().attempt(asServiceRole(insert(ALICE_USER, { kind: "fax" })));
    expect(kind.ok).toBe(false);
    expect(kind.said).toMatch(/table_requests_contact_kind_check/);

    const empty = await db().attempt(asServiceRole(insert(ALICE_USER, { value: "" })));
    expect(empty.ok).toBe(false);
    expect(empty.said).toMatch(/table_requests_contact_value_check/);

    const unknownState = await db().attempt(asServiceRole(insert(ALICE_USER, { delivery: "paid" })));
    expect(unknownState.ok).toBe(false);
    expect(unknownState.said).toMatch(/table_requests_delivery_check/);

    const emailedUnstamped = await db().attempt(asServiceRole(insert(ALICE_USER, { delivered: false })));
    expect(emailedUnstamped.ok).toBe(false);
    expect(emailedUnstamped.said).toMatch(/table_requests_delivery_stamp_check/);

    const pendingStamped = await db().attempt(asServiceRole(insert(ALICE_USER, { delivery: "pending" })));
    expect(pendingStamped.ok).toBe(false);
    expect(pendingStamped.said).toMatch(/table_requests_delivery_stamp_check/);
  });

  it("has no column for a fee, a deposit or a payment", () => {
    const columns = db().sql(
      "select string_agg(column_name, ',' order by column_name) from information_schema.columns where table_schema = 'public' and table_name = 'table_requests'",
    );
    expect(columns).not.toMatch(/fee|price|amount|payment|deposit|charge|stripe/);
  });

  it("refuses every browser read and write, the requester's own included", async () => {
    for (const [role, sub] of [["anon", null], ["authenticated", ALICE_USER], ["authenticated", STRANGER_USER]] as const) {
      const read = await db().attempt(asBrowserRole(role, sub, "select count(*) from public.table_requests"));
      expect(read.ok, `${role} ${sub} read`).toBe(false);
      expect(read.said).toMatch(/42501|permission denied/);
      const contact = await db().attempt(asBrowserRole(role, sub, "select contact_value from public.table_requests"));
      expect(contact.ok, `${role} ${sub} contact`).toBe(false);
      const write = await db().attempt(asBrowserRole(role, sub, insert(ALICE_USER)));
      expect(write.ok, `${role} ${sub} insert`).toBe(false);
      expect(write.said).toMatch(/42501|permission denied/);
      const update = await db().attempt(asBrowserRole(role, sub, "update public.table_requests set requester_name = 'tampered'"));
      expect(update.ok, `${role} ${sub} update`).toBe(false);
      const remove = await db().attempt(asBrowserRole(role, sub, "delete from public.table_requests"));
      expect(remove.ok, `${role} ${sub} delete`).toBe(false);
    }
    expect(db().sql("select count(*) from public.table_requests where requester_name = 'tampered'")).toBe("0");
    expect(lastLine(db().sql("select count(*) from public.table_requests"))).toBe("2");
  });

  it("leaves with the account: deleting the auth user erases its requests and nobody else's", async () => {
    expect(db().sql(`select count(*) from public.table_requests where requester_user_id = '${BOB_USER}'`)).toBe("1");
    const deleted = await db().attempt(`delete from auth.users where id = '${BOB_USER}'`);
    expect(deleted.ok, deleted.said).toBe(true);
    expect(db().sql(`select count(*) from public.table_requests where requester_user_id = '${BOB_USER}'`)).toBe("0");
    expect(db().sql(`select count(*) from public.table_requests where requester_user_id = '${ALICE_USER}'`)).toBe("1");
  });

  it("0241 admits a durable resolving claim", async () => {
    const after = await db().attempt(asServiceRole(insert(ALICE_USER, { delivery: "resolving", delivered: false })));
    expect(after.ok, after.said).toBe(true);
  });

  it("0241 holds SQL transitions to the delivery machine, including terminal refusals", () => {
    const now = Date.parse("2026-11-16T12:00:00.000Z");
    const events: TableRequestDeliveryEvent[] = ["begin_send", "confirm_not_sent", "confirm_sent"];
    const expectedTransitions = {
      resolving: { begin_send: "pending", confirm_not_sent: "not_sent", confirm_sent: null },
      pending: { begin_send: null, confirm_not_sent: null, confirm_sent: "emailed" },
      emailed: { begin_send: null, confirm_not_sent: null, confirm_sent: null },
      not_sent: { begin_send: null, confirm_not_sent: null, confirm_sent: null },
    } satisfies Record<TableRequestDelivery, Record<TableRequestDeliveryEvent, TableRequestDelivery | null>>;
    for (const delivery of TABLE_REQUEST_DELIVERIES) {
      for (const event of events) {
        const deliveredAt = delivery === "emailed" ? new Date(now).toISOString() : null;
        const state: TableRequestDeliveryState = delivery === "emailed"
          ? { delivery, deliveredAt: deliveredAt!, revision: 0 }
          : { delivery, deliveredAt: null, revision: 0 };
        const expectedDelivery = expectedTransitions[delivery][event];
        const expected = {
          delivery: expectedDelivery ?? delivery,
          deliveredAt: expectedDelivery === "emailed" ? new Date(now).toISOString() : deliveredAt,
          revision: expectedDelivery === null ? 0 : 1,
        };
        const transitioned = transitionTableRequestDelivery(state, event, 0, now);
        expect(transitioned, `${delivery} ${event}`).toEqual(expected);
        const id = db().sql(asServiceRole(insert(ALICE_USER, { delivery, delivered: deliveredAt !== null }) + " returning id"));
        const target = { begin_send: "pending", confirm_not_sent: "not_sent", confirm_sent: "emailed" }[event];
        const stamp = event === "confirm_sent" ? `'${new Date(now).toISOString()}'` : "null";
        const result = db().sql(asServiceRole(`select count(*) from public.transition_table_request(
          '${id}', '${ALICE_USER}', '${delivery}', 0, '${target}', ${stamp})`));
        expect(result, `${delivery} ${event}`).toBe(expectedDelivery === null ? "0" : "1");
        expect(result, `${delivery} ${event} parity`).toBe(transitioned === state ? "0" : "1");
        const stored = JSON.parse(db().sql(`select json_build_object('delivery', delivery, 'revision', revision,
          'stamped', delivered_at is not null) from public.table_requests where id = '${id}'`));
        expect(stored).toEqual({ delivery: expected.delivery, revision: expected.revision, stamped: expected.deliveredAt !== null });
        expect(stored).toEqual({ delivery: transitioned.delivery, revision: transitioned.revision, stamped: transitioned.deliveredAt !== null });
      }
    }
  });

  it("0241 gives concurrent positive and negative claims one winner and refuses stale revisions", async () => {
    const id = db().sql(asServiceRole(insert(ALICE_USER, { delivery: "resolving", delivered: false }) + " returning id"));
    const claim = (target: string, requester = ALICE_USER, revision = 0) => asServiceRole(`select count(*) from
      public.transition_table_request('${id}', '${requester}', 'resolving', ${revision}, '${target}', null)`);
    expect(db().sql(claim("pending", STRANGER_USER))).toBe("0");
    expect(db().sql(claim("pending", ALICE_USER, 1))).toBe("0");
    const results = await db().concurrentResults([claim("pending"), claim("not_sent")]);
    expect(results.sort()).toEqual(["0", "1"]);
    expect(db().sql(`select revision from public.table_requests where id = '${id}'`)).toBe("1");
    expect(db().sql(claim("pending"))).toBe("0");
    expect(db().sql(claim("not_sent"))).toBe("0");
  });

  it("0241 refuses browser RPCs and retains account-deletion cleanup", async () => {
    for (const role of ["anon", "authenticated"] as const) {
      const result = await db().attempt(asBrowserRole(role, ALICE_USER, `select * from public.transition_table_request(
        gen_random_uuid(), '${ALICE_USER}', 'resolving', 0, 'pending', null)`));
      expect(result.ok).toBe(false);
      expect(result.said).toMatch(/permission denied/);
    }
    db().sql(`insert into auth.users (id) values ('${BOB_USER}')`);
    db().sql(asServiceRole(insert(BOB_USER, { delivery: "not_sent", delivered: false })));
    db().sql(`delete from auth.users where id = '${BOB_USER}'`);
    expect(db().sql(`select count(*) from public.table_requests where requester_user_id = '${BOB_USER}'`)).toBe("0");
  });

  it("0326 takes one answer from the pub it was sent to, by the same rule as the app", async () => {
    const [today, tomorrow] = db().sql(`select (now() at time zone 'Europe/London')::date || ',' ||
      ((now() at time zone 'Europe/London')::date + 1)`).split(",") as [string, string];
    const states = [null, ...TABLE_REQUEST_OUTCOMES];
    const quote = (value: string | null) => value === null ? "null" : `'${value}'`;
    const answer = (id: string, from: string | null, to: string, venue = VENUE) => `select count(*) from
      public.answer_table_request('${id}', array['${venue}'], ${quote(from)}, ${quote(to)},
        (select reservation_revision from public.table_requests where id='${id}'),'${STRANGER_USER}')`;
    const add = (date: string, outcome: string | null, delivery = "emailed") => {
      const id = db().sql(asServiceRole(insert(ALICE_USER, { delivery, delivered: delivery === "emailed" }) + " returning id"));
      db().sql(`update public.table_requests set requested_date = '${date}', requested_time='00:00', outcome = ${quote(outcome)},
        outcome_at = ${outcome ? "now()" : "null"} where id = '${id}'`);
      return id;
    };
    for (const date of [today, tomorrow]) for (const from of states) for (const to of TABLE_REQUEST_OUTCOMES) {
      expect(db().sql(asServiceRole(answer(add(date, from), from, to))), `${date} ${from} ${to}`)
        .toBe(canAnswerTableRequest(from, to, date, today) ? "1" : "0");
    }
    const early = add(today, "accepted");
    db().sql(`update public.table_requests set requested_time='23:59:59.999999' where id='${early}'`);
    expect(db().sql(asServiceRole(answer(early, "accepted", "came")))).toBe("0");
    expect(db().sql(asServiceRole(answer(early, "accepted", "missed")))).toBe("0");
    const id = add(tomorrow, null);
    expect(db().sql(asServiceRole(answer(id, null, "accepted", "venue-elsewhere")))).toBe("0");
    expect(db().sql(asServiceRole(answer(add(tomorrow, null, "pending"), null, "accepted")))).toBe("0");
    const both = await db().concurrentResults([asServiceRole(answer(id, null, "accepted")), asServiceRole(answer(id, null, "declined"))]);
    expect(both.sort()).toEqual(["0", "1"]);
    for (const role of ["anon", "authenticated"] as const) {
      const refused = await db().attempt(asBrowserRole(role, ALICE_USER, answer(id, "accepted", "declined")));
      expect(refused.said).toMatch(/permission denied/);
    }
  });

  it("0339 keeps one of the pub's own areas for a request it expects, from the area the tapper saw", async () => {
    const quote = (value: string | null) => value === null ? "null" : `'${value}'`;
    const hold = (id: string, from: string | null, to: string | null, venue = VENUE) => `select count(*) from
      public.hold_table_request('${id}', array['${venue}'], ${quote(from)}, ${quote(to)},
        (select reservation_revision from public.table_requests where id='${id}'),'${STRANGER_USER}')`;
    const area = (venue: string, name: string) => db().sql(asServiceRole(
      `select id from public.add_venue_area('${venue}', array['${venue}'], '${name}', null)`));
    const add = (outcome: string | null, delivery = "emailed") => {
      const id = db().sql(asServiceRole(insert(ALICE_USER, { delivery, delivered: delivery === "emailed" }) + " returning id"));
      db().sql(`update public.table_requests set outcome = ${quote(outcome)}, outcome_at = ${outcome ? "now()" : "null"} where id = '${id}'`);
      return id;
    };
    const kept = (id: string) => db().sql(`select coalesce(area_id::text, '') from public.table_requests where id = '${id}'`);
    const [snug, garden, theirs] = [area(VENUE, "The snug"), area(VENUE, "Garden"), area("venue-elsewhere", "Back room")];

    for (const outcome of [null, ...TABLE_REQUEST_OUTCOMES]) {
      expect(db().sql(asServiceRole(hold(add(outcome), null, snug))), String(outcome)).toBe(keepsArea(outcome) ? "1" : "0");
    }
    expect(db().sql(asServiceRole(hold(add("accepted", "pending"), null, snug)))).toBe("0");

    const id = add("accepted");
    // Another pub's area, another pub's request, and a tap that changes nothing.
    expect(db().sql(asServiceRole(hold(id, null, theirs)))).toBe("0");
    expect(db().sql(asServiceRole(hold(id, null, theirs, "venue-elsewhere")))).toBe("0");
    expect(db().sql(asServiceRole(hold(id, null, null)))).toBe("0");
    const both = await db().concurrentResults([asServiceRole(hold(id, null, snug)), asServiceRole(hold(id, null, garden))]);
    expect(both.sort()).toEqual(["0", "1"]);
    const won = kept(id);
    expect([snug, garden]).toContain(won);
    // A screen that still shows no area cannot move it. The screen that saw it can, and can let it go.
    expect(db().sql(asServiceRole(hold(id, null, won === snug ? garden : snug)))).toBe("0");
    expect(db().sql(asServiceRole(hold(id, won, won === snug ? garden : snug)))).toBe("1");
    expect(db().sql(asServiceRole(hold(id, kept(id), null)))).toBe("1");
    expect(kept(id)).toBe("");

    for (const role of ["anon", "authenticated"] as const) {
      const refused = await db().attempt(asBrowserRole(role, ALICE_USER, hold(id, null, snug)));
      expect(refused.said).toMatch(/permission denied/);
    }
    // Removing an area lets its groups go and keeps their requests.
    expect(db().sql(asServiceRole(hold(id, null, snug)))).toBe("1");
    db().sql(asServiceRole(`delete from public.venue_areas where id = '${snug}'`));
    expect(kept(id)).toBe("");

    const file = "20261227185000_0339_table_request_holds";
    const serviceFile = "20261229101000_0349_table_service";
    db().applyFile(join(process.cwd(), `supabase/migrations/rollback/${serviceFile}_rollback.sql`));
    db().applyFile(join(process.cwd(), `supabase/migrations/rollback/${file}_rollback.sql`));
    expect(db().sql(`select count(*) from information_schema.columns where table_name = 'table_requests' and column_name = 'area_id'`)).toBe("0");
    expect(db().sql("select count(*) from pg_proc where proname = 'hold_table_request'")).toBe("0");
    expect(db().sql(`select count(*) from public.table_requests where id = '${id}'`)).toBe("1");
    db().applyFile(join(process.cwd(), `supabase/migrations/${file}.sql`));
    db().applyFile(join(process.cwd(), `supabase/migrations/${serviceFile}.sql`));
    expect(db().sql(asServiceRole(hold(id, null, garden)))).toBe("1");
  });
});

describe.skipIf(skipReason !== null)("0349 table service", () => {
  it("serialises reservations and walk-ins, releases seats once and rolls back", async () => {
    const floor = "table-service";
    const service = (body: object) => asServiceRole(`select public.table_service(array['${floor}'],'${JSON.stringify({ ...body, operator: STRANGER_USER })}')`);
    const areaId = db().sql(asServiceRole(`select id from public.add_venue_area('${floor}',array['${floor}'],'Room',8)`));
    const add = () => db().sql(asServiceRole(insert(ALICE_USER).replace(VENUE, floor)
      .replace("'2026-11-14', '19:30'", "((now()+interval '5 minute') at time zone 'Europe/London')::date,((now()+interval '5 minute') at time zone 'Europe/London')::time") + " returning id"));
    const expired = db().sql(asServiceRole(insert(ALICE_USER).replace(VENUE, floor)
      .replace("'2026-11-14'", "current_date - 2") + " returning id"));
    expect(db().sql(service({ type: "withdraw", id: expired, requester: ALICE_USER }))).toBe("false");
    const a = add(), b = add();
    const confirm = (id: string) => service({ type: "confirm", id, from: null, areaId });
    const race = await db().concurrentResults([confirm(a), confirm(b)]);
    expect([...race].sort()).toEqual(["false", "true"]);
    const winner = db().sql(`select id from public.table_requests where area_id='${areaId}'`);
    expect([a, b]).toContain(winner);
    const id = "a7100000-1111-4111-8111-111111111111";
    const seat = service({ type: "seat", id, areaId });
    expect(db().sql(service({ type: "join", id, size: 2 }))).toBe("true");
    expect(db().sql(seat)).toBe("false");
    const withdraw = (requester: string) => asServiceRole(`select public.table_service(array['${floor}'],
      '${JSON.stringify({ type: "withdraw", id: winner, requester })}')`);
    expect(db().sql(withdraw(STRANGER_USER))).toBe("false");
    expect(db().sql(withdraw(ALICE_USER))).toBe("true");
    expect(db().sql(seat)).toBe("true");
    expect(db().sql(seat)).toBe("false");
    expect(db().sql(confirm(winner === a ? b : a))).toBe("false");
    expect(db().sql(service({ type: "leave", id, areaId: null }))).toBe("false");
    expect(db().sql(service({ type: "leave", id, areaId }))).toBe("true");
    expect(db().sql(confirm(winner === a ? b : a))).toBe("true");
    const file = "20261229101000_0349_table_service";
    db().applyFile(join(process.cwd(), `supabase/migrations/rollback/${file}_rollback.sql`));
    expect(db().sql("select count(*) from pg_proc where proname in ('table_service','table_requests_open','table_operator')")).toBe("0");
    expect(db().sql("select to_regclass('pubmax_private.table_request_attempts') is null")).toBe("t");
    expect(db().sql(`select outcome from public.table_requests where id='${winner}'`)).toBe("declined");

    // 0339 allowed both private holds. Neither can promise a seat on upgrade.
    const snug = db().sql(asServiceRole(`select id from public.add_venue_area('${floor}',array['${floor}'],'Snug',8)`));
    const first = add(), other = add();
    db().sql(`update public.table_requests set outcome='accepted',outcome_at=now(),area_id='${snug}' where id in ('${first}','${other}')`);
    db().applyFile(join(process.cwd(), `supabase/migrations/${file}.sql`));
    expect(JSON.parse(db().sql(service({ type: "read" })))).toEqual({ open: false, revision: 0, parties: [] });
    const confirmed = () => db().sql(`select count(*) from public.table_requests where reservation_confirmed and area_id='${snug}'`);
    const upgrade = service({ type: "confirm", id: first, from: "accepted", areaId: snug });
    expect(confirmed()).toBe("0");
    expect(db().sql(upgrade)).toBe("false");
    expect(db().sql(asServiceRole(`select count(*) from public.answer_table_request('${other}', array['${floor}'], 'accepted', 'waitlisted',0,'${STRANGER_USER}')`))).toBe("1");
    expect(db().sql(upgrade)).toBe("true");
    expect(db().sql(upgrade)).toBe("false");
    expect(confirmed()).toBe("1");
    const stale = asServiceRole(`select count(*) from public.answer_table_request('${first}',array['${floor}'],'accepted','waitlisted',0,'${STRANGER_USER}')`);
    expect(db().sql(stale)).toBe("0");
    const hold = (from: string, to: string, revision: number) => db().sql(asServiceRole(
      `select count(*) from public.hold_table_request('${first}',array['${floor}'],${from},${to},${revision},'${STRANGER_USER}')`));
    expect(hold(`'${snug}'`, `'${areaId}'`, 1)).toBe("0");
    expect(hold(`'${snug}'`, "null", 0)).toBe("0");
    expect(confirmed()).toBe("1");
    expect(hold(`'${snug}'`, "null", 1)).toBe("1");
    expect(hold("null", `'${snug}'`, 2)).toBe("1");
    expect(confirmed()).toBe("0");
  });
});

describe.skipIf(skipReason !== null)("0349 edge cases", () => {
  it("keeps the seat check after the operator marks a confirmed group present", () => {
    const venue = "arrived";
    const ids = `array['${venue}']`;
    db().sql(`insert into public.venue_operators(account_id,venue_id,verification_state,evidence_kind)
      values ('${ALICE_USER}','${venue}','verified','phone')`);
    const add = (room: string, seats: string) => db().sql(asServiceRole(
      `select id from public.add_venue_area('${venue}',${ids},'${room}',${seats})`));
    const areaId = add("Room", "8"), garden = add("Garden", "null"), snug = add("Snug", "8");
    const id = db().sql(asServiceRole(insert(STRANGER_USER).replace(VENUE, venue)
      .replace("'2026-11-14'", "current_date+1") + " returning id"));
    const data = { type: "confirm", operator: ALICE_USER, id, areaId, revision: 0, from: null };
    expect(db().sql(asServiceRole(`select public.table_service(${ids},'${JSON.stringify(data)}')`))).toBe("true");
    db().sql(`update public.table_requests set outcome='came' where id='${id}'`);
    const move = (to: string) => db().sql(asServiceRole(`select count(*) from public.hold_table_request(
      '${id}',${ids},'${areaId}','${to}',2,'${ALICE_USER}')`));
    expect(move(garden)).toBe("0");
    db().sql(`update public.venue_areas set state='full' where id='${garden}'`);
    expect(move(garden)).toBe("0");
    expect(move(snug)).toBe("1");
    const heldUntil = () => db().sql(`select reservation_until from public.table_requests where id='${id}'`);
    const end = heldUntil();
    expect(end).not.toBe("");
    expect(db().sql(asServiceRole(`select count(*) from public.hold_table_request(
      '${id}',${ids},'${snug}',null,3,'${ALICE_USER}')`))).toBe("1");
    expect(heldUntil()).toBe(end);
    expect(db().sql(asServiceRole(`select count(*) from public.hold_table_request(
      '${id}',${ids},null,'${areaId}',4,'${ALICE_USER}')`))).toBe("1");
    expect(heldUntil()).toBe(end);
  });

  it("keeps the promised times when the pub publishes a match later", () => {
    const venue = "late-screen";
    const ids = `array['${venue}']`;
    db().sql(`insert into public.venue_operators(account_id,venue_id,verification_state,evidence_kind)
      values ('${ALICE_USER}','${venue}','verified','phone')`);
    const areaId = db().sql(asServiceRole(`select id from public.add_venue_area('${venue}',${ids},'Main',8)`));
    const add = (time: string) => {
      const id = db().sql(asServiceRole(insert(STRANGER_USER).replace(VENUE, venue)
        .replace("'2026-11-14', '19:30'", `current_date+2, '${time}'`) + " returning id"));
      const data = { type: "confirm", operator: ALICE_USER, id, areaId, revision: 0, from: null };
      return db().sql(asServiceRole(`select public.table_service(${ids},'${JSON.stringify(data)}')`));
    };
    expect(add("18:00")).toBe("true");
    db().sql(`insert into public.operator_proposals (venue_id,account_id,type,status,payload)
      values ('${venue}','${ALICE_USER}','event','accepted',jsonb_build_object('screening','match','title','Match',
        'startsAt','18:00 London time','onDate',current_date+2))`);
    expect(add("19:59")).toBe("false");
    expect(add("20:00")).toBe("true");
  });

  it("refuses a stay that ended after the transaction started", () => {
    const venue = "elapsed-stay";
    const ids = `array['${venue}']`;
    db().sql(`insert into public.venue_operators(account_id,venue_id,verification_state,evidence_kind)
      values ('${ALICE_USER}','${venue}','verified','phone')`);
    const areaId = db().sql(asServiceRole(`select id from public.add_venue_area('${venue}',${ids},'Main',8)`));
    const id = db().sql(asServiceRole(insert(STRANGER_USER).replace(VENUE, venue) + " returning id"));
    const data = { type: "confirm", operator: ALICE_USER, id, areaId, revision: 0, from: null };
    const result = db().sql(`begin;
      with moment as (select (now()+(clock_timestamp()-now())/2-interval '2 hours') at time zone 'Europe/London' as arrival)
      update public.table_requests set requested_date=arrival::date,requested_time=arrival::time from moment where id='${id}';
      set local role service_role;
      select public.table_service(${ids},'${JSON.stringify(data)}'); rollback;`);
    expect(result).toBe("false");
  });

  it("honours a screening filed under another pub ID when moving a group", () => {
    const venue = "screen-now", alias = "screen-before";
    const venues = `array['${venue}','${alias}']`;
    db().sql(`insert into public.venue_operators(account_id,venue_id,verification_state,evidence_kind)
      values ('${ALICE_USER}','${venue}','verified','phone');
      insert into public.operator_proposals (venue_id,account_id,type,status,payload)
      values ('${alias}','${ALICE_USER}','event','accepted',jsonb_build_object('screening','match','title','Match',
        'startsAt','18:00 London time','onDate',current_date+2))`);
    const area = db().sql(asServiceRole(`select id from public.add_venue_area('${venue}',${venues},'Main',8)`));
    const add = (time: string) => db().sql(asServiceRole(insert(STRANGER_USER).replace(VENUE, venue)
      .replace("'2026-11-14', '19:30'", `current_date+2, '${time}'`) + " returning id"));
    const first = add("18:00"), second = add("20:15");
    db().sql(`update public.table_requests set outcome='accepted',outcome_at=now() where id in ('${first}','${second}')`);
    const hold = (id: string) => db().sql(asServiceRole(`select count(*) from public.hold_table_request(
      '${id}',${venues},null,'${area}',1,'${ALICE_USER}')`));
    expect(hold(first)).toBe("1");
    expect(hold(second)).toBe("0");
  });

  it("refuses a revoked or shadowed operator inside the transaction, including a replay", () => {
    const venue = "claim-race", alias = "former-id";
    const venues = `array['${venue}','${alias}']`;
    const service = (body: object, operator: string | null = ALICE_USER) => db().sql(asServiceRole(
      `select public.table_service(${venues},'${JSON.stringify({ ...body, operator })}')`));
    const areaId = db().sql(asServiceRole(`select id from public.add_venue_area('${alias}',${venues},'Bar',10)`));
    const id = db().sql(asServiceRole(insert(STRANGER_USER).replace(VENUE, alias)
      .replace("'2026-11-14'", "current_date + 1") + " returning id"));
    const ticket = db().sql("select gen_random_uuid()");
    const join = { type: "join", id: ticket, size: 2 };
    const confirm = { type: "confirm", id, areaId, from: null, revision: 0 };
    const seat = { type: "seat", id: ticket, areaId };
    db().sql(`insert into public.venue_operators(account_id,venue_id,verification_state,evidence_kind)
      values ('${ALICE_USER}','${alias}','verified','phone')`);
    expect(service(join)).toBe("true");
    db().sql(`update public.venue_operators set verification_state='revoked' where venue_id='${alias}'`);
    expect(service(confirm)).toBe("false");
    expect(service(join)).toBe("false");
    expect(service(seat, null)).toBe("false");
    db().sql(`update public.venue_operators set verification_state='verified' where venue_id='${alias}';
      insert into public.venue_operators(account_id,venue_id,verification_state,evidence_kind)
      values ('${ALICE_USER}','${venue}','pending','phone')`);
    expect(service(confirm)).toBe("false");
    expect(service({ ...join, id: db().sql("select gen_random_uuid()") })).toBe("false");
    expect(service(seat)).toBe("false");
    expect(service({ type: "leave", id: ticket, areaId: null })).toBe("false");
    expect(db().sql(`select reservation_revision from public.table_requests where id='${id}'`)).toBe("0");
    db().sql(`delete from public.venue_operators where venue_id='${venue}'`);
    expect(service(confirm)).toBe("true");
    expect(service(seat)).toBe("true");
    const release = asServiceRole(`select count(*) from public.hold_table_request(
      '${id}',${venues},'${areaId}',null,1,'${ALICE_USER}')`);
    const cancel = asServiceRole(`select count(*) from public.answer_table_request(
      '${id}',${venues},'accepted','cancelled',1,'${ALICE_USER}')`);
    db().sql(`insert into public.venue_operators(account_id,venue_id,verification_state,evidence_kind)
      values ('${ALICE_USER}','${venue}','revoked','phone')`);
    expect(db().sql(release)).toBe("0");
    expect(db().sql(cancel)).toBe("0");
    db().sql(`update public.venue_operators set verification_state='verified' where venue_id='${venue}'`);
    expect(db().sql(cancel)).toBe("1");
  });

  it("closes requests when a claim ends, even if that same claim is verified again", () => {
    const venue = "claim-turnover";
    const service = (body: object) => db().sql(asServiceRole(`select public.table_service(array['${venue}'],'${JSON.stringify(body)}')`));
    const read = () => JSON.parse(service({ type: "read" }));
    const open = (operator: string, revision: number) => service({ type: "open", operator, revision });
    db().sql(`insert into public.venue_operators(account_id,venue_id,verification_state,evidence_kind) values
      ('${ALICE_USER}','${venue}','verified','phone'), ('${STRANGER_USER}','${venue}','pending','phone')`);
    expect(open(STRANGER_USER, 0)).toBe("false");
    expect(open(ALICE_USER, 0)).toBe("false");
    const room = db().sql(asServiceRole(`select id from public.add_venue_area('${venue}',array['${venue}'],'Main',6)`));
    expect(open(ALICE_USER, 0)).toBe("true");
    expect(read()).toEqual({ open: true, revision: 1, parties: [] });
    db().sql(`update public.venue_operators set verification_state='revoked' where venue_id='${venue}' and account_id='${ALICE_USER}';
      update public.venue_operators set verification_state='verified' where venue_id='${venue}'`);
    expect(read()).toEqual({ open: false, revision: 2, parties: [] });
    expect(open(STRANGER_USER, 0)).toBe("false");
    expect(open(STRANGER_USER, 2)).toBe("true");
    db().sql(asServiceRole(`delete from public.venue_areas where id='${room}'`));
    expect(read().open).toBe(false);
    expect(service({ type: "delivery", limit: 3 })).toBe("false");
    db().sql(`delete from public.venue_operators where venue_id='${venue}' and account_id='${STRANGER_USER}'`);
    expect(read()).toEqual({ open: false, revision: 4, parties: [] });
  });

  it("lets a canonical operator reopen when the alias claim is shadowed", () => {
    const venue = "canonical-venue", alias = "alias-venue";
    db().sql(asServiceRole(`select id from public.add_venue_area('${alias}',array['${alias}'],'Main',8)`));
    const service = (body: object) => JSON.parse(db().sql(asServiceRole(
      `select public.table_service(array['${venue}','${alias}'],'${JSON.stringify(body)}')`)));
    db().sql(`insert into public.venue_operators(account_id,venue_id,verification_state,evidence_kind)
      values ('${ALICE_USER}','${alias}','verified','phone')`);
    expect(service({ type: "open", operator: ALICE_USER, revision: 0 })).toBe(true);
    db().sql(`insert into public.venue_operators(account_id,venue_id,verification_state,evidence_kind)
      values ('${ALICE_USER}','${venue}','pending','phone'), ('${STRANGER_USER}','${venue}','verified','phone')`);
    const read = service({ type: "read" });
    const delivery = () => service({ type: "delivery", limit: 3 });
    expect(read.open).toBe(false);
    expect(delivery()).toBe(false);
    expect(service({ type: "open", operator: ALICE_USER, revision: read.revision })).toBe(false);
    expect(service({ type: "open", operator: STRANGER_USER, revision: read.revision })).toBe(true);
    expect(service({ type: "read" }).open).toBe(true);
    expect(delivery()).toEqual({ revision: 2, claims: [[STRANGER_USER, expect.any(String), expect.any(String), null]] });
  });

  it("keeps one decision per retry ID without recording contact details or the account", async () => {
    const bind = (id: string, audience: string | null) => asServiceRole(
      `select public.table_service(array['key-test'],'${JSON.stringify({ type: "bind", id, audience })}')#>>'{}'`);
    const id = db().sql("select gen_random_uuid()");
    const digest = "a".repeat(64);
    expect(db().sql(bind(id, null))).toBe("closed");
    expect(db().sql(bind(id, digest))).toBe("closed");
    expect(db().sql(`select to_jsonb(r)-'id'-'expires_at' from pubmax_private.table_request_attempts r where id='${id}'`))
      .toBe('{"audience": null}');
    const next = db().sql("select gen_random_uuid()");
    const race = await db().concurrentResults([bind(next, digest), bind(next, "b".repeat(64))]);
    expect(race.sort()).toEqual(["bound", "changed"]);
    db().sql(`update pubmax_private.table_request_attempts set expires_at=now()-interval '1 day' where id='${id}'`);
    expect(db().sql(bind(id, digest))).toBe("bound");
  });

  it("admits a walk-in after hidden parties leave the active list", () => {
    const venue = "walk-in-expiry";
    const service = (body: object) => asServiceRole(`select public.table_service(array['${venue}'],'${JSON.stringify({ ...body, operator: STRANGER_USER })}')`);
    db().sql(`insert into pubmax_private.walk_ins(id,venue_id,seats,joined_at)
      select gen_random_uuid(),'${venue}',2,now()-interval '5 hours' from generate_series(1,100)`);
    expect(JSON.parse(db().sql(service({ type: "read" }))).parties).toEqual([]);
    const stale = db().sql(`select id from pubmax_private.walk_ins where venue_id='${venue}' limit 1`);
    expect(db().sql(service({ type: "join", id: stale, size: 2 }))).toBe("false");
    expect(db().sql(service({ type: "leave", id: stale, areaId: null }))).toBe("false");
    const id = "a7100000-1111-4111-8111-111111111112";
    const join = service({ type: "join", id, size: 2 });
    expect(db().sql(join)).toBe("true");
    expect(db().sql(join)).toBe("true");
    expect(JSON.parse(db().sql(service({ type: "read" }))).parties).toHaveLength(1);
    expect(db().sql(service({ type: "leave", id, areaId: null }))).toBe("true");
    expect(db().sql(join)).toBe("false");
  });
});
