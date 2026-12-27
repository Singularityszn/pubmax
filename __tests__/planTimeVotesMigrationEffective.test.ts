import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { asServiceRole, postgresSkipReason, startMigratedPostgres, type PostgresSession } from "./helpers/postgres";

const id = "33333333-3333-4333-8333-333800000001";
const host = "33333333-3333-4333-8333-333800000002";
const voter = "33333333-3333-4333-8333-333800000003";
const other = "33333333-3333-4333-8333-333800000004";
const hash = "a".repeat(64);
const invite = "e".repeat(32);
const file = "20261227184000_0338_plan_time_votes";
const migration = join(process.cwd(), "supabase/migrations");
let db: PostgresSession;
const skip = postgresSkipReason();

beforeAll(async () => {
  if (skip) return;
  db = await startMigratedPostgres({ label: "plan-time-0338", database: "plan_time_0338" });
});
afterAll(async () => { await db?.stop(); });

it.skipIf(!!skip)("keeps a reply that beats cancellation and rolls back a reply that loses", async () => {
  const repeat = "33333333-3333-4333-8333-333800000005";
  const member = "33333333-3333-4333-8333-333800000006";
  const start = db.sql("select date_trunc('second',now()) + interval '2 days'");
  db.sql(`
    insert into auth.users(id) values ('${member}');
    insert into public.plans(id,title,start_time,status,invite_token)
      values ('${repeat}','Friday','${start}','ready',repeat('b',32));
    insert into public.plan_stops(plan_id,venue_id,venue_name,position) values ('${repeat}','a','A',0);
    insert into public.plan_crew_members(id,plan_id,name,token_hash,user_id)
      values ('${member}','${repeat}','Alex','${hash}','${member}');
  `);
  const cancel = asServiceRole(`select public.cancel_repeat_plan('${repeat}','${member}','${hash}',
    'Friday','${start}',array['a'],repeat('b',32))`);
  const reply = asServiceRole(`do $$ begin
    insert into public.plan_invite_rsvps(plan_id,submitter_hash,display_name,status)
      values ('${repeat}',repeat('a',64),'Sam','maybe');
    exception when sqlstate 'PM338' then null;
  end $$;`);
  const [result] = await db.concurrentResults([cancel, reply]);
  expect(["ok", "conflict"]).toContain(result);
  const saved = db.sql(`select status, (select count(*) from public.plan_invite_rsvps where plan_id='${repeat}')
    from public.plans where id='${repeat}'`);
  expect(saved).toBe(result === "ok" ? "abandoned|0" : "ready|1");
  db.sql(`delete from public.plans where id='${repeat}'; delete from auth.users where id='${member}'`);
});

it.skipIf(!!skip)("keeps votes private, forgets withdrawn accounts and atomically confirms only one choice", async () => {
  const present = () => db.sql("select to_regclass('pubmax_private.plan_time_ballots') is not null");
  const rollback = () => db.applyFile(join(migration, "rollback", file + "_rollback.sql"));
  rollback();
  expect(present()).toBe("f");
  db.applyFile(join(migration, file + ".sql"));
  expect(present()).toBe("t");
  db.sql(`
    insert into auth.users(id) values ('${voter}'), ('${other}');
    insert into public.plans(id,title,start_time,invite_token)
      values ('${id}','Friday',now()+interval '2 days','${invite}');
    insert into public.plan_stops(plan_id,venue_id,venue_name,position) values ('${id}','a','A',0);
    insert into public.plan_crew_members(id,plan_id,name,token_hash)
      values ('${host}','${id}','Alex','${hash}');
  `);
  const starts = [1,2].map(n => db.sql(`select date_trunc('second',now()) + interval '${n} days'`));
  const call = (action: string, account?: string, index?: number, link = invite) => asServiceRole(`
    select public.plan_time_vote_atomic('${id}',
      ${account ? `null,null,'${link}','${account}'` : `'${host}','${hash}',null,null`},
      '${action}', ${action === "start" ? `array['${starts.join("','")}']::timestamptz[]` : "null"},
      ${index ?? "null"}, ${index === undefined ? "null" : `'${starts[index]}'`})::text`);
  const result = (sql: string) => JSON.parse(db.sql(sql));
  const count = () => db.sql("select count(*) from pubmax_private.plan_time_ballots");
  expect(result(call("start")).status).toBe("ok");
  const reply = (status: string) => `public.save_plan_invite_rsvp_reply('${id}',repeat('c',64),'Sam','${status}',
    gen_random_uuid(),null,'Sam',repeat('d',64),repeat('e',64),repeat('f',64),clock_timestamp(),200)`;
  for (const status of ["going", "maybe"]) {
    db.sql(asServiceRole(`do $$ begin
      perform ${reply(status)};
      raise exception 'accepted a reply while voting';
    exception when sqlstate 'PMVOT' then null;
    end $$;`));
  }
  expect(db.sql(`select count(*) from public.plan_crew_members where plan_id='${id}'`)).toBe("1");
  expect(result(call("vote", voter, 1, "f".repeat(32))).status).toBe("missing");
  expect(result(call("confirm", voter, 1)).status).toBe("forbidden");
  await db.concurrent([call("vote", voter, 0), call("vote", other, 1)]);
  expect(result(call("read", voter))).toMatchObject({ counts: [1,1], mine: 0 });
  expect(db.sql(call("read", other))).not.toContain(voter);
  expect(result(call("withdraw", other, 1)).mine).toBeNull();
  db.sql(`delete from auth.users where id='${voter}'`);
  expect(count()).toBe("0");
  db.sql(call("vote", other, 0));
  const answers = await db.concurrentResults([call("confirm", undefined, 0), call("confirm", undefined, 1)]);
  expect(answers.map(raw => JSON.parse(raw).status).sort()).toEqual(["closed", "ok"]);
  expect(result(call("vote", other, 0)).status).toBe("closed");
  expect(result(call("read", other)).confirmed).toBe(true);
  expect(count()).toBe("0");
  expect(db.sql(`select count(*) from public.plan_invite_rsvps where plan_id='${id}'`)).toBe("0");
  db.sql(asServiceRole(`do $$ begin
    perform set_config('request.headers', '{"x-pubmax-rsvp-start":"2026-01-01T12:00:00Z"}', true);
    perform ${reply("going")};
    raise exception 'accepted a delayed reply after the group changed the time';
  exception when sqlstate 'PMTIM' then null;
  end $$;`));
  expect(db.sql(`select count(*) from public.plan_crew_members where plan_id='${id}'`)).toBe("1");
  expect(result(asServiceRole(`select ${reply("maybe")}`)).outcome).toBe("saved");
  db.sql(`delete from public.plan_invite_rsvps where plan_id='${id}';
    update public.plans set start_time=now()+interval '3 days' where id='${id}'`);
  expect(result(call("start")).status).toBe("ok");
  db.sql(call("vote", other, 1));
  db.sql(`update pubmax_private.plan_time_polls set expires_at=now()-interval '1 second'`);
  expect(result(call("read", other)).starts).toBeNull();
  expect(count()).toBe("0");
  expect(result(call("start")).status).toBe("ok");
  db.sql(call("vote", other, 1));
  const replacement = "c".repeat(32);
  db.sql(`update public.plans set invite_token='${replacement}' where id='${id}'`);
  expect(result(call("read", other)).status).toBe("missing");
  expect(result(call("read", other, undefined, replacement)).starts).toBeNull();
  expect(count()).toBe("0");
  expect(result(call("start")).status).toBe("ok");
  db.sql(`insert into public.plan_crew_members(plan_id,name,user_id,token_hash)
    values ('${id}','Taylor','${other}','${"b".repeat(64)}')`);
  expect(result(call("vote", other, 1, replacement)).mine).toBe(1);
  db.sql(`update public.plan_crew_members set membership_revoked_at=now() where user_id='${other}'`);
  expect(count()).toBe("0");
  expect(result(call("vote", other, 1, replacement)).status).toBe("forbidden");
  db.sql(`update public.plan_crew_members set membership_revoked_at=now() where id='${host}'`);
  expect(result(call("confirm", undefined, 1)).status).toBe("forbidden");
  expect(db.sql("select count(*) from pubmax_private.plan_time_polls")).toBe("0");
  rollback();
  expect(present()).toBe("f");
});
