import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { startPostgres, type PostgresSession } from "./helpers/postgres";

const root = process.cwd();
const forward = join(root, "supabase/migrations/20261216120000_0322_pint_drop_public_feed_index.sql");
const rollback = join(root, "supabase/migrations/rollback/20261216120000_0322_pint_drop_public_feed_index_rollback.sql");

// The read PostgREST sends for listVisibleHistory: `visibility=neq.legacy` becomes `<>`.
const feed = "select id from public.pint_drops where status = 'visible' and visibility <> 'legacy' order by created_at desc limit 500";
const plan = () => db.sql(`set enable_seqscan = off; explain (costs off) ${feed};`);
const rows = () => db.sql(`select md5(string_agg(id::text, ',')) from (${feed}) feed;`);
const exists = (index: string) => db.sql(`select to_regclass('public.${index}') is not null;`);

let db: PostgresSession;

beforeAll(async () => {
  db = await startPostgres({ label: "pint-drop-public-feed-index" });
  db.sql(`
    create table public.pint_drops (
      id bigint generated always as identity primary key,
      status text not null,
      visibility text not null,
      created_at timestamptz not null
    );
    create index visit_reports_visible_created_idx on public.pint_drops (created_at desc)
      where status = 'visible' and (visibility is distinct from 'legacy');
    insert into public.pint_drops (status, visibility, created_at)
      select (array['visible', 'hidden', 'removed'])[1 + n % 3],
             (array['public', 'legacy', 'friends'])[1 + (n / 3) % 3],
             now() - n * interval '1 minute'
        from generate_series(1, 20000) n;
    analyze public.pint_drops;
  `);
});

afterAll(async () => { await db?.stop(); });

describe("0322 public Pint Drop feed index", () => {
  it("lets the feed read use an index, keeps the same rows, and rolls back", () => {
    expect(plan()).not.toContain("visit_reports_visible_created_idx");
    const before = rows();

    db.applyFile(forward);
    expect(plan()).toContain("pint_drops_public_feed_created_idx");
    expect(exists("visit_reports_visible_created_idx")).toBe("f");
    expect(rows()).toBe(before);

    db.applyFile(rollback);
    expect(exists("visit_reports_visible_created_idx")).toBe("t");
    expect(exists("pint_drops_public_feed_created_idx")).toBe("f");
    expect(plan()).not.toContain("pint_drops_public_feed_created_idx");
    expect(rows()).toBe(before);
  });
});
