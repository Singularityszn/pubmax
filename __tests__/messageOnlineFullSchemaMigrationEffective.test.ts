import { readdirSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startPostgres, type PostgresSession } from "./helpers/postgres";

const migrations = join(process.cwd(), "supabase/migrations");
const forwardName = "20261212130000_0320_message_online.sql";
let db: PostgresSession;
const a = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const b = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const c = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const chat = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

beforeAll(async () => {
  db = await startPostgres({ label: "online-full-schema" });
  db.applyFile(join(process.cwd(), "scripts/rls/session-fixture.sql"));
  for (const name of readdirSync(migrations).filter((name) => name.endsWith(".sql") && name <= forwardName).sort()) db.applyFile(join(migrations, name));
}, 180_000);
afterAll(async () => { await db?.stop(); });

describe("online authorisation on the real schema", () => {
  it("requires both participants to have sent a live message", () => {
    db.sql(`insert into auth.users (id) values ('${a}'), ('${b}'), ('${c}');
      insert into public.profiles (id,user_id,handle) values ('${a}','${a}','amy'), ('${b}','${b}','bea'), ('${c}','${c}','cat');
      insert into public.conversations (id,kind,handle_a,handle_b) values ('${chat}','direct','amy','bea');
      select public.message_online_beat('${a}'); select public.message_online_beat('${b}');
      insert into public.messages (conversation_id,sender_handle,body) values ('${chat}','amy','Hello');`);
    const seen = (actor: string) => db.sql(`select coalesce(string_agg(handle, ','),'') from public.message_online_read('${actor}');`);
    expect(seen(a)).toBe("");
    expect(seen(b)).toBe("");
    expect(seen(c)).toBe("");
    db.sql(`insert into public.messages (conversation_id,sender_handle,body) values ('${chat}','bea','Hello');`);
    expect(seen(a)).toBe("bea");
    expect(seen(b)).toBe("amy");
    db.sql(`select public.message_online_set_visible('${b}',false);`);
    expect(seen(a)).toBe("");
    expect(seen(b)).toBe("");
    db.sql(`select public.message_online_set_visible('${b}',true);
      insert into public.social_blocks(blocker_profile_id, blocked_profile_id) values ('${b}','${a}');`);
    expect(seen(a)).toBe("");
    db.sql(`delete from public.social_blocks;
      update public.messages set unsent_at=now(), body='' where conversation_id='${chat}' and sender_handle='bea';`);
    expect(seen(a)).toBe("");
    db.sql(`update public.messages set unsent_at=null, body='Hello' where conversation_id='${chat}' and sender_handle='bea';
      insert into public.conversation_deletions(conversation_id,handle,deleted_sequence) values ('${chat}','bea',2);`);
    expect(seen(a)).toBe("");
    expect(db.expectRefusal(`set role authenticated; select * from public.message_online_read('${a}');`)).toContain("permission denied");
  });
  it("removes online activity before account records are archived", () => {
    db.sql(`select public.message_online_beat('${c}');`);
    const order = db.sql("select string_agg(tgname, ',' order by tgname) from pg_trigger where tgrelid='auth.users'::regclass and not tgisinternal and (tgtype & 11) = 11;");
    expect(order.indexOf("aaa_message_online_delete")).toBeGreaterThanOrEqual(0);
    expect(order.indexOf("aaa_message_online_delete")).toBeLessThan(order.indexOf("profiles_delete_on_auth_user_delete"));
    db.sql(`delete from auth.users where id = '${c}';`);
    expect(db.sql(`select count(*) from public.message_online_status where user_id='${c}';`)).toBe("0");
    expect(db.sql(`select count(*) from public.deleted_account_records where account_user_id='${c}' and source_table='message_online_status';`)).toBe("0");
    expect(Number(db.sql(`select count(*) from public.deleted_account_records where account_user_id='${c}' and source_table='profiles';`))).toBeGreaterThan(0);
  });

  it("admits a crowded address while keeping account IDs out of limiter keys", () => {
    db.sql(`insert into auth.users (id) select md5('online-crowd-' || n)::uuid from generate_series(1, 30) n;`);
    expect(db.sql(`select count(*) filter (where public.check_rate_limit('message-online:beat:' || repeat('a', 64), 600, 60000)) from generate_series(1, 120);`)).toBe("0");
    db.sql(`select public.message_online_beat(md5('online-crowd-' || n)::uuid) from generate_series(1, 30) n cross join generate_series(1, 4);`);
    expect(db.sql(`select count(*) from public.message_online_status where user_id in (select md5('online-crowd-' || n)::uuid from generate_series(1, 30) n) and last_seen_at > now() - interval '75 seconds';`)).toBe("30");
    expect(db.sql(`select count(*) from public.rate_limits where key like 'message-online:%' and key ~ '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';`)).toBe("0");
  });

});
