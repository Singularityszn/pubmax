// Migration 0321 on a real PostgreSQL replay: a Plan holds up to ten stops.
// Before it, a ten-stop create breaks the position check and a seven-stop
// route or proposal is invalid. After it, ten stops save, Stop 10 takes an
// arrival and completes, and the recap takes ten stops. Eleven stays invalid.

import { createHash } from "node:crypto";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MAX_PLAN_STOP_COUNT } from "@/lib/planStopCount";
import { asServiceRole, postgresSkipReason, startPostgres, type PostgresSession } from "./helpers/postgres";

const skipReason = postgresSkipReason();
const directory = join(process.cwd(), "supabase/migrations");
const name = "20261213120000_0321_plan_ten_stops.sql";
const forward = join(directory, name);
const rollback = join(directory, "rollback/20261213120000_0321_plan_ten_stops_rollback.sql");

const hex = (value: string) => createHash("sha256").update(value).digest("hex");
const uuid = (kind: number, n: number) => `${String(kind).padStart(8, "0")}-0000-4000-8000-${String(n).padStart(12, "0")}`;
const hostHash = (n: number) => hex(`host-${n}`);
const stops = (count: number, positioned = false) => JSON.stringify(Array.from({ length: count }, (_, index) => ({
  venueId: `venue-${index}`, venueName: `Venue ${index}`, ...(positioned ? { position: index } : {}),
})));

let session: PostgresSession | null = null;
function db() { if (!session) throw new Error("The test database is not running."); return session; }
function call(statement: string): string { return db().sql(asServiceRole(statement)); }

function create(n: number, count: number): string {
  return call(`select public.create_plan_idempotent_atomic('${uuid(1, n)}'::uuid,'Ten stops','2026-12-20T19:00:00Z',
    '${stops(count)}'::jsonb,'${uuid(2, n)}'::uuid,'Host','${hostHash(n)}','2026-12-13T12:00:00Z','${hex(`key-${n}`)}','${hex(`request-${n}`)}',null,null,null)`);
}
function replace(n: number, count: number, revision = 1): string {
  return call(`select public.replace_plan_route_atomic('${uuid(1, n)}','${hostHash(n)}',${revision},'${stops(count)}'::jsonb,null,false)`);
}
function propose(n: number, count: number): void {
  db().sql(`insert into public.plan_route_proposals
    (id,plan_id,proposed_by_member_id,expected_route_revision,stops,reason,resolved_constraint_ids,unresolved_constraint_ids,status,idempotency_key,created_at)
    values ('${uuid(3, n)}','${uuid(1, n)}','${uuid(2, n)}',1,'${stops(count, true)}'::jsonb,'Route','[]'::jsonb,'[]'::jsonb,'pending','proposal-${n}',now())`);
}
function decide(n: number): string {
  return call(`select public.decide_plan_route_proposal_atomic('${uuid(1, n)}','${uuid(3, n)}','${hostHash(n)}','accepted','decision-${n}',now())`);
}
function arrive(n: number, position: number): string {
  return call(`select public.add_plan_action_idempotent_atomic('${uuid(1, n)}','${hostHash(n)}','${uuid(4, n)}','arrived',${position},'${hex(`arrive-${n}`)}','${hex(`arrive-request-${n}`)}',now())`);
}
function stopCount(n: number): string { return db().sql(`select count(*) from public.plan_stops where plan_id='${uuid(1, n)}'`); }

beforeAll(async () => {
  if (skipReason) return;
  session = await startPostgres({ label: "plan-ten-stops-0321", database: "plan_ten_stops_0321" });
  try {
    db().applyFile(join(process.cwd(), "scripts/rls/session-fixture.sql"));
    for (const file of readdirSync(directory).filter((entry) => entry.endsWith(".sql") && entry < name).sort()) db().applyFile(join(directory, file));
  } catch (error) { await session.stop(); session = null; throw error; }
}, 600_000);
afterAll(async () => { await session?.stop(); session = null; });

describe.skipIf(skipReason !== null)("0321 a Plan holds up to ten stops", () => {
  it("matches the app vocabulary", () => {
    expect(MAX_PLAN_STOP_COUNT).toBe(10);
  });

  it("before 0321: ten stops break the position check and seven stops are invalid", () => {
    expect(() => create(1, 10)).toThrow(/plan_stops_position_check/);
    expect(create(2, 6)).toBe("created");
    expect(replace(2, 7)).toBe("invalid");
    propose(2, 7);
    expect(decide(2)).toBe("invalid");
    expect(stopCount(2)).toBe("6");
  });

  it("after 0321: ten stops save through create, replace and proposal, and eleven stay invalid", () => {
    db().applyFile(forward);
    expect(create(3, 10)).toBe("created");
    expect(stopCount(3)).toBe("10");
    expect(create(4, 6)).toBe("created");
    expect(replace(4, 11)).toBe("invalid");
    expect(replace(4, 10)).toBe("ok");
    expect(stopCount(4)).toBe("10");
    expect(create(5, 6)).toBe("created");
    propose(5, 10);
    expect(decide(5)).toBe("decided");
    expect(stopCount(5)).toBe("10");
    expect(create(6, 6)).toBe("created");
    propose(6, 11);
    expect(decide(6)).toBe("invalid");
    expect(stopCount(6)).toBe("6");
  });

  it("after 0321: Stop 10 takes an arrival, the Plan completes and the recap takes ten stops", () => {
    expect(arrive(3, 10)).toBe("invalid");
    expect(arrive(3, 9)).toBe("applied");
    expect(call(`select public.complete_plan_atomic('${uuid(1, 3)}','${hostHash(3)}',1,'${uuid(5, 3)}','${uuid(6, 3)}','get_home',null,
      '{"kind":"get_home","optionId":"walk","evidenceSnapshot":{"label":"Walk home"}}'::jsonb,now())`)).toBe("completed");
    expect(db().sql(`select qualifying_arrival_stop_position from public.plan_completions where plan_id='${uuid(1, 3)}'`)).toBe("9");
    const recap = JSON.stringify(Array.from({ length: 10 }, (_, index) => ({ position: index, venueId: `venue-${index}`, caption: "" })));
    const completedAt = db().sql(`select completed_at from public.plan_completions where plan_id='${uuid(1, 3)}'`);
    db().sql(`insert into auth.users (id) values ('${uuid(7, 3)}')`);
    const memory = call(`select public.create_plan_recap_atomic('${uuid(7, 3)}','${uuid(5, 3)}','Ten stops','${completedAt}','${recap}'::jsonb)`);
    expect(memory).toMatch(/^[0-9a-f-]{36}$/);
    expect(db().sql(`select count(*) from public.night_moments where memory_id='${memory}'`)).toBe("10");
  });

  it("re-applies cleanly", () => {
    db().applyFile(forward);
    expect(replace(4, 11, 2)).toBe("invalid");
    expect(replace(4, 9, 2)).toBe("ok");
  });

  it("rollback: seven stops are invalid again and saved ten-stop Plans keep their stops", () => {
    db().applyFile(rollback);
    expect(create(8, 6)).toBe("created");
    expect(replace(8, 7)).toBe("invalid");
    expect(() => create(9, 10)).toThrow(/plan_stops_position_check/);
    expect(stopCount(3)).toBe("10");
    expect(stopCount(5)).toBe("10");
    expect(db().sql(`select string_agg(convalidated::text, ',' order by conname) from pg_constraint
      where conname in ('plan_stops_position_check','plan_actions_stop_position_check','plan_completions_qualifying_arrival_shape')`)).toBe("false,false,false");
  });
});
