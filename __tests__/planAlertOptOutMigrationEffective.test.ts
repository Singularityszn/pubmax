import { readdirSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { postgresSkipReason, startPostgres, type PostgresSession } from "./helpers/postgres";

const migrations = join(process.cwd(), "supabase/migrations");
const migration = "20261205120000_0302_plan_alert_opt_out.sql";
const user = "20000000-0000-4000-8000-000000000301";
let session: PostgresSession | undefined;

function db(): PostgresSession {
  if (!session) throw new Error("PostgreSQL session unavailable");
  return session;
}

describe.skipIf(postgresSkipReason() !== null)("Plan alert opt-out storage", () => {
  beforeAll(async () => {
    session = await startPostgres({ label: "plan-alert-opt-out", database: "pubmax_plan_alert_opt_out" });
    db().applyFile(join(process.cwd(), "scripts/rls/session-fixture.sql"));
    for (const name of readdirSync(migrations).filter((name) => name.endsWith(".sql") && name < migration).sort()) {
      db().applyFile(join(migrations, name));
    }
    db().sql(`
      insert into auth.users (id) values ('${user}');
      insert into public.message_notification_preferences (user_id, enabled, preview) values ('${user}', true, false);
    `);
  }, 600_000);

  afterAll(async () => { await session?.stop(); });

  it("stores a service-role-only opt-out that defaults to off and rolls back", () => {
    expect(() => db().sql(`select plan_alerts_off from public.message_notification_preferences`)).toThrow(/plan_alerts_off/);

    db().applyFile(join(migrations, migration));
    expect(db().sql(`select plan_alerts_off from public.message_notification_preferences where user_id = '${user}'`)).toBe("f");
    db().sql(`update public.message_notification_preferences set plan_alerts_off = true where user_id = '${user}'`);
    expect(db().sql(`select enabled::text || ',' || plan_alerts_off::text from public.message_notification_preferences where user_id = '${user}'`)).toBe("true,true");
    for (const role of ["anon", "authenticated"]) {
      expect(db().sql(`select has_table_privilege('${role}', 'public.message_notification_preferences', 'SELECT')`)).toBe("f");
      expect(db().sql(`select has_table_privilege('${role}', 'public.message_notification_preferences', 'UPDATE')`)).toBe("f");
    }

    db().applyFile(join(migrations, "rollback", migration.replace(".sql", "_rollback.sql")));
    expect(() => db().sql(`select plan_alerts_off from public.message_notification_preferences`)).toThrow(/plan_alerts_off/);
    expect(db().sql(`select enabled from public.message_notification_preferences where user_id = '${user}'`)).toBe("t");
  });
});
