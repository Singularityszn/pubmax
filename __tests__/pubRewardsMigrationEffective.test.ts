// Migration 0327 on real PostgreSQL: a code works once and only at its pub, a
// day gives one point, two codes at once never spend the same points, and the
// rows leave with the account.

import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { asServiceRole, postgresSkipReason, startMigratedPostgres, type PostgresSession } from "./helpers/postgres";

const NAME = "20261224160000_0327_pub_visit_rewards";
const FORWARD = join(process.cwd(), `supabase/migrations/${NAME}.sql`);
const ROLLBACK = join(process.cwd(), `supabase/migrations/rollback/${NAME}_rollback.sql`);
const GUEST = "a3270000-0000-4000-8000-000000000001";
const OTHER = "a3270000-0000-4000-8000-000000000002";
const PUB = "venue-crown";

let pg: PostgresSession;
const sql = (statement: string) => pg.sql(statement);
const code = (value: string, options: { user?: string; reward?: string; venue?: string; age?: string } = {}) => sql(asServiceRole(`
  insert into public.pub_visit_codes (user_id, venue_id, code, reward_id, expires_at)
  values ('${options.user ?? GUEST}', '${options.venue ?? PUB}', '${value}', ${options.reward ? `'${options.reward}'` : "null"}, now() + interval '${options.age ?? "15 minutes"}')
  on conflict (user_id, venue_id) do update set code = excluded.code, reward_id = excluded.reward_id, expires_at = excluded.expires_at, attempt = null, answer = null`));
const using = (value: string, venues = `'${PUB}'`, attempt = "gen_random_uuid()") => asServiceRole(
  `select outcome || ':' || visits || ':' || coalesce(kind, '') from public.use_pub_visit_code('${value}', array[${venues}], ${attempt})`);
const earlierVisits = (count: number, user = GUEST) => sql(`insert into public.pub_visits (user_id, venue_id, visit_day)
  select '${user}', '${PUB}', date '2026-01-01' + n from generate_series(1, ${count}) n on conflict do nothing`);

beforeAll(async () => {
  if (postgresSkipReason()) return;
  pg = await startMigratedPostgres({ label: "pub-rewards-0327", database: "pubmax_pub_rewards_0327" });
  sql(`insert into auth.users (id) values ('${GUEST}'), ('${OTHER}')`);
}, 300_000);
afterAll(async () => { await pg?.stop(); });

describe.skipIf(postgresSkipReason())("pub visits and rewards (0327)", () => {
  it("counts one visit a day and uses a code once, at its own pub, before it runs out", () => {
    code("ABCDEF");
    expect(sql(using("ABCDEF", "'venue-lamb'"))).toBe("");
    expect(sql(using("ABCDEF"))).toBe("visit:1:");
    expect(sql(using("ABCDEF"))).toBe("");
    code("ABCDEG");
    expect(sql(using("ABCDEG"))).toBe("already:1:");
    code("ABCDEH", { age: "-1 minutes" });
    expect(sql(using("ABCDEH"))).toBe("");
  });

  it("spends points once when two tills use one guest's codes together", async () => {
    const reward = sql(`insert into public.pub_rewards (venue_id, kind, visits) values ('${PUB}', 'snack', 5) returning id`);
    code("BBBBBB", { user: OTHER, reward });
    expect(sql(using("BBBBBB"))).toBe("no_reward:1:");
    earlierVisits(6, OTHER);
    code("BBBBBC", { user: OTHER, reward });
    // The same pub under a former id holds a second live code for the same guest.
    code("BBBBBD", { user: OTHER, reward, venue: "venue-crown-old" });
    const both = await pg.concurrentResults([
      using("BBBBBC", `'${PUB}', 'venue-crown-old'`), using("BBBBBD", `'${PUB}', 'venue-crown-old'`),
    ]);
    expect(both.sort()).toEqual(["no_reward:2:", "reward:2:snack"]);
    // The answer was lost on the way to the bar: two repeats of that check together still spend once.
    earlierVisits(12, OTHER);
    code("BBBBBF", { user: OTHER, reward });
    const again = using("BBBBBF", `'${PUB}', 'venue-crown-old'`, `'${GUEST}'`);
    expect(await pg.concurrentResults([again, again])).toEqual(["reward:3:snack", "reward:3:snack"]);
    expect(sql(using("BBBBBF"))).toBe("");
    expect(sql(`select count(*) from public.pub_reward_uses where user_id = '${OTHER}'`)).toBe("2");
    sql(`update public.pub_rewards set ended_at = now() where id = '${reward}'`);
    earlierVisits(20, OTHER);
    code("BBBBBE", { user: OTHER, reward });
    expect(sql(using("BBBBBE"))).toMatch(/^no_reward:/);
  });

  it("leaves with the account, and the rollback applies cleanly", () => {
    sql(`delete from auth.users where id = '${OTHER}'`);
    for (const table of ["pub_visits", "pub_reward_uses", "pub_visit_codes"]) {
      expect(sql(`select count(*) from public.${table} where user_id = '${OTHER}'`)).toBe("0");
    }
    pg.applyFile(ROLLBACK);
    expect(sql("select to_regclass('public.pub_visits') is null and to_regclass('public.pub_rewards') is null")).toBe("t");
    pg.applyFile(FORWARD);
    expect(sql("select count(*) from public.pub_visits")).toBe("0");
  });
});
