
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { postgresSkipReason, startMigratedPostgres, type PostgresSession } from "./helpers/postgres";

const skipReason = postgresSkipReason();
const wine = { category: "wine", pence: 550, serving: null, source: "community", reportedAt: "2026-09-25T12:00:00.000Z" };
function hostHash(suffix: string): string { return suffix.repeat(64); }
let session: PostgresSession | null = null;
function db(): PostgresSession {
  if (!session) throw new Error("PostgreSQL session unavailable");
  return session;
}
function id(suffix: string): string { return `10000000-0000-4000-8000-00000000000${suffix}`; }
function memberId(suffix: string): string { return `20000000-0000-4000-8000-00000000000${suffix}`; }
function proposalId(suffix: string): string { return `30000000-0000-4000-8000-00000000000${suffix}`; }
function create(suffix: string, evidence: typeof wine): void {
  expect(db().sql(`select public.create_plan_idempotent_atomic(
    '${id(suffix)}'::uuid, 'Route', '2026-09-30T19:00:00Z',
    '[{"venueId":"venue-x","venueName":"X"},{"venueId":"venue-y","venueName":"Y"},{"venueId":"venue-z","venueName":"Z"}]'::jsonb,
    '${memberId(suffix)}'::uuid, 'Host', '${hostHash(suffix)}',
    '2026-09-29T12:00:00Z', '${suffix.repeat(64)}', '${suffix.repeat(64)}', null, null, null)`)).toBe("created");
  const stops = JSON.stringify([
    { venueId: "venue-a", venueName: "A", position: 0 },
    { venueId: "venue-b", venueName: "B", position: 1, selectedDrinkPriceEvidence: evidence },
    { venueId: "venue-c", venueName: "C", position: 2 },
  ]);
  db().sql(`insert into public.plan_route_proposals
    (id,plan_id,proposed_by_member_id,expected_route_revision,stops,reason,resolved_constraint_ids,unresolved_constraint_ids,status,idempotency_key,created_at)
    values ('${proposalId(suffix)}','${id(suffix)}','${memberId(suffix)}',1,'${stops}'::jsonb,'Route','[]'::jsonb,'[]'::jsonb,'pending','proposal-${suffix}',now())`);
}
function decide(suffix: string): string {
  return db().sql(`select public.decide_plan_route_proposal_atomic('${id(suffix)}'::uuid,'${proposalId(suffix)}'::uuid,
    '${hostHash(suffix)}','accepted','decision-${suffix}',now())`);
}
function saved(suffix: string): Array<unknown> {
  return JSON.parse(db().sql(`select jsonb_agg(selected_drink_price_evidence order by position)::text from public.plan_stops where plan_id='${id(suffix)}'`));
}

beforeAll(async () => {
  if (skipReason) return;
  session = await startMigratedPostgres({ label: "plan-evidence-proposal", database: "pubmax_plan_evidence_proposal" });
}, 600_000);
afterAll(async () => { await session?.stop(); session = null; });

describe.skipIf(skipReason !== null)("0168 accepted proposals follow current drink context", () => {
  it.each([
    ["5", { drinkCategory: "beer", zeroProof: false }, null],
    ["6", { drinkCategory: "wine", zeroProof: true }, null],
    ["7", { drinkCategory: "wine", zeroProof: false }, wine],
  ] as const)("accepts proposal %s without restoring incompatible price evidence", (suffix, context, expected) => {
    create(suffix, wine);
    expect(db().sql(`select public.update_legacy_plan_status_context_atomic(
      '${id(suffix)}'::uuid, '${hostHash(suffix)}', null, '${JSON.stringify(context)}'::jsonb)`)).toBe("ok");
    expect(decide(suffix)).toBe("decided");
    expect(saved(suffix)).toEqual([null, expected, null]);
    expect(decide(suffix)).toBe("already_decided");
    expect(saved(suffix)).toEqual([null, expected, null]);
  });

});
