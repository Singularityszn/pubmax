import { readdirSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { postgresSkipReason, startPostgres, type PostgresSession } from "./helpers/postgres";

const skipReason = postgresSkipReason();
const directory = join(process.cwd(), "supabase/migrations");
const name = "20261107210000_0223_crew_join_notification_kinds.sql";
let session: PostgresSession | null = null;
function db() { if (!session) throw new Error("No test cluster"); return session; }

function insert(kind: string): string {
  try {
    db().sql(`insert into public.notifications(recipient_handle, actor_handle, kind, subject_ref, subject_label)
      values ('soho_host', 'new_face', '${kind}', '4f6b0c1e-2a7d-4c55-9a3e-1b2c3d4e5f60', 'Thursday in Soho')`);
    return "inserted";
  } catch {
    return "refused";
  }
}

beforeAll(async () => {
  if (skipReason) return;
  session = await startPostgres({ label: "crew-join-kinds-0223", database: "pubmax_crew_join_kinds" });
  try {
    db().applyFile(join(process.cwd(), "scripts/rls/session-fixture.sql"));
    for (const file of readdirSync(directory).filter((entry) => entry.endsWith(".sql") && entry < name).sort()) db().applyFile(join(directory, file));
  } catch (error) { await session.stop(); session = null; throw error; }
}, 180_000);
afterAll(async () => { await session?.stop(); });

describe.skipIf(skipReason !== null)("0223 crew join notification kinds", () => {
  it("refuses the two crew kinds before the migration", () => {
    expect(insert("crew_join_request")).toBe("refused");
    expect(insert("crew_join_accepted")).toBe("refused");
  });

  it("accepts them after it, keeps the old kinds, and still refuses an invented one", () => {
    db().applyFile(join(directory, name));
    db().applyFile(join(directory, name));
    expect(insert("crew_join_request")).toBe("inserted");
    expect(insert("crew_join_accepted")).toBe("inserted");
    expect(insert("follow")).toBe("inserted");
    expect(insert("crew_join_declined")).toBe("refused");
    // Reads stay as before: row security on, a recipient reads only their own
    // rows (0067), and an anonymous reader reads none.
    expect(db().sql("select relrowsecurity from pg_class where oid = 'public.notifications'::regclass")).toBe("t");
    expect(db().sql(`select string_agg(policyname, ',' order by policyname) from pg_policies
      where schemaname = 'public' and tablename = 'notifications' and cmd in ('SELECT', 'ALL')`))
      .toBe("notifications_anon_deny,notifications_recipient_select");
  });

  it("rollback deletes only the crew rows and refuses the crew kinds again", () => {
    db().applyFile(join(directory, "rollback/20261107210000_0223_crew_join_notification_kinds_rollback.sql"));
    expect(db().sql("select count(*) from public.notifications where kind like 'crew_join_%'")).toBe("0");
    expect(db().sql("select count(*) from public.notifications where kind = 'follow'")).toBe("1");
    expect(insert("crew_join_request")).toBe("refused");
  });
});

describe.skipIf(skipReason !== null)("Plan and Crew alerts migration", () => {
  it("widens the Activity kinds and enforces account, session, and optional Plan scope", () => {
    const migration = "20261202213000_0293_plan_crew_alerts.sql";
    const plan = "c0000000-0000-4000-8000-000000000001";
    const members = ["1", "2", "3"].map((n) => `a0000000-0000-4000-8000-00000000000${n}`);
    const sessions = ["1", "2", "3"].map((n) => `b0000000-0000-4000-8000-00000000000${n}`);
    const [guest, other, expired] = members;
    const targets = (ids: string[], scope: string | null) => db().sql(
      `set role service_role;
       select token from public.plan_alert_targets(
         array[${ids.map((id) => `'${id}'`).join(",")}]::uuid[], ${scope ? `'${scope}'` : "null"}
       ) order by token; reset role;`,
    );
    expect(insert("plan_updated")).toBe("refused");
    db().applyFile(join(directory, name));
    db().applyFile(join(directory, "20261201170000_0282_plan_push_ownership.sql"));
    db().applyFile(join(directory, migration));
    try {
      expect(insert("plan_updated")).toBe("inserted");
      for (const [index, userId] of members.entries()) {
        db().sql(`insert into auth.users(id) values ('${userId}');
          insert into auth.sessions(id, user_id, not_after)
            values ('${sessions[index]}', '${userId}', ${index === 2 ? "now() - interval '1 day'" : "null"});
          insert into public.plan_push_owners(token_hash, token, platform, user_id, session_id, sequence)
            values ('hash-${index}', 'web-${index}', 'web', '${userId}', '${sessions[index]}', 1);`);
      }
      db().sql(`insert into public.plans(id, title, start_time) values ('${plan}', 'Friday', now());
        insert into public.plan_crew_members(plan_id, name, token_hash, user_id)
          values ('${plan}', 'Guest', repeat('a', 64), '${guest}');`);
      expect(targets([guest!, other!, expired!], null)).toBe("web-0\nweb-1");
      expect(targets([guest!, other!, expired!], plan)).toBe("web-0");
      expect(targets([other!], plan)).toBe("");
      expect(targets([], null)).toBe("");
      db().sql(`update public.plan_crew_members set membership_revoked_at = now() where plan_id = '${plan}';`);
      expect(targets([guest!], plan)).toBe("");
      expect(db().sql(`select has_function_privilege('anon', 'public.plan_alert_targets(uuid[],uuid)', 'EXECUTE')`)).toBe("f");
      expect(db().sql(`select has_function_privilege('authenticated', 'public.plan_alert_targets(uuid[],uuid)', 'EXECUTE')`)).toBe("f");
    } finally {
      db().applyFile(join(directory, "rollback", migration.replace(/\.sql$/, "_rollback.sql")));
    }
    expect(insert("plan_updated")).toBe("refused");
    expect(insert("crew_join_request")).toBe("inserted");
    expect(db().sql("select to_regprocedure('public.plan_alert_targets(uuid[],uuid)') is null")).toBe("t");
  });
});
