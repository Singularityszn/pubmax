import { readdirSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { postgresSkipReason, startPostgres, type PostgresSession } from "./helpers/postgres";

const migrations = join(process.cwd(), "supabase/migrations");
const migration = "20261202213000_0293_host_rsvp_notifications.sql";
const plan = "10000000-0000-4000-8000-000000000001";
const host = "20000000-0000-4000-8000-000000000001";
const guest = "20000000-0000-4000-8000-000000000002";
const revoked = "20000000-0000-4000-8000-000000000003";
const hostSession = "30000000-0000-4000-8000-000000000001";
const guestSession = "30000000-0000-4000-8000-000000000002";
const revokedSession = "30000000-0000-4000-8000-000000000003";
let session: PostgresSession | undefined;

function db(): PostgresSession {
  if (!session) throw new Error("PostgreSQL session unavailable");
  return session;
}

describe.skipIf(postgresSkipReason() !== null)("host RSVP delivery storage", () => {
  beforeAll(async () => {
    session = await startPostgres({ label: "host-rsvp-notifications", database: "pubmax_host_rsvp" });
    db().applyFile(join(process.cwd(), "scripts/rls/session-fixture.sql"));
    for (const name of readdirSync(migrations).filter((name) => name.endsWith(".sql") && name < migration).sort()) {
      db().applyFile(join(migrations, name));
    }
    db().sql(`
      insert into auth.users (id) values ('${host}'), ('${guest}'), ('${revoked}');
      insert into auth.sessions (id, user_id, not_after) values
        ('${hostSession}', '${host}', null), ('${guestSession}', '${guest}', null),
        ('${revokedSession}', '${revoked}', now() - interval '1 hour');
      insert into public.plan_push_owners (token_hash, token, platform, user_id, session_id, sequence) values
        ('host-web', 'host-web', 'web', '${host}', '${hostSession}', 1),
        ('host-ios', 'host-ios', 'ios', '${host}', '${hostSession}', 1),
        ('guest-web', 'guest-web', 'web', '${guest}', '${guestSession}', 1),
        ('expired-web', 'expired-web', 'web', '${revoked}', '${revokedSession}', 1);
      insert into public.plans (id, title, start_time) values ('${plan}', 'Example night', now());
    `);
  }, 600_000);

  afterAll(async () => { await session?.stop(); });

  it("gates RSVP events on a new reply and selects only the named account's active web registrations", () => {
    const emit = () => db().sql(`insert into public.notifications (recipient_handle, actor_handle, kind, subject_ref, subject_label)
      values ('host', '', 'rsvp_going', 'plan:${plan}', 'Guest')`);
    expect(emit).toThrow(/notifications_kind_chk/);
    db().applyFile(join(migrations, migration));
    const reply = (status: string) => JSON.parse(db().sql(`select public.save_plan_invite_rsvp_reply(
      '${plan}', repeat('a',64), 'Guest', '${status}', '${guest}', null, 'Guest',
      repeat('b',64), repeat('c',64), repeat('d',64), now(), 200)`)) as unknown;

    expect(reply("maybe")).toMatchObject({ outcome: "saved", status_changed: true });
    expect(reply("maybe")).toMatchObject({ outcome: "saved", status_changed: false });
    expect(reply("declined")).toMatchObject({ outcome: "saved", status_changed: true });
    expect(reply("invalid")).toMatchObject({ outcome: "invalid", status_changed: false });
    expect(db().sql(`select token from public.plan_push_account_web_targets('${host}')`)).toBe("host-web");
    expect(db().sql(`select token from public.plan_push_account_web_targets('${revoked}')`)).toBe("");
    for (const role of ["anon", "authenticated"]) {
      for (const signature of [
        "plan_push_account_web_targets(uuid)",
        "save_plan_invite_rsvp_reply(uuid,text,text,text,uuid,uuid,text,text,text,text,timestamptz,integer)",
      ]) {
        expect(db().sql(`select has_function_privilege('${role}', 'public.${signature}', 'EXECUTE')`)).toBe("f");
      }
    }
    expect(emit).not.toThrow();
    db().applyFile(join(migrations, "rollback", migration.replace(".sql", "_rollback.sql")));
    expect(emit).toThrow(/notifications_kind_chk/);
    expect(db().sql("select count(*) from public.notifications where kind like 'rsvp_%'")).toBe("0");
    expect(db().sql(`select status from public.plan_invite_rsvps where plan_id = '${plan}'`)).toBe("declined");
  });
});
