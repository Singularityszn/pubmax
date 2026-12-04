import { readdirSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { postgresSkipReason, startPostgres, type PostgresSession } from "./helpers/postgres";

const root = join(process.cwd(), "supabase/migrations");
const name = "20260809120000_0096_profile_covers_and_card.sql";
const profile = "a2960000-0000-4000-8000-000000000001";
const user = "a2960000-0000-4000-8000-000000000002";
const generation = "a2960000-0000-4000-8000-000000000003";
const key = `covers/${profile}/${generation}/cover.jpg`;
const skipReason = postgresSkipReason();
let db: PostgresSession;

beforeAll(async () => {
  if (skipReason) return;
  db = await startPostgres({ label: "profile-cover-migration" });
  db.applyFile(join(process.cwd(), "scripts/rls/session-fixture.sql"));
  for (const file of readdirSync(root).filter((file) => file.endsWith(".sql") && file <= name).sort()) {
    db.applyFile(join(root, file));
  }
}, 300_000);
afterAll(async () => db?.stop());

describe.skipIf(skipReason !== null)("Cover migration", () => {
  it("enforces cover and card constraints and deletes cover data on tombstone and rollback", () => {
    db.sql(`insert into auth.users(id) values ('${user}');
      insert into public.profiles(id,user_id,handle,cover_object_key,cover_generation,cover_moderation_state,favourite_drink,interests,workplace)
      values ('${profile}','${user}','covertest','${key}','${generation}','approved',repeat('a',40),repeat('b',140),repeat('c',60));`);
    expect(db.expectRefusal(`update public.profiles set cover_object_key='covers/wrong/cover.jpg' where id='${profile}';`)).toMatch(/check constraint/);
    for (const [column, length] of [["favourite_drink", 41], ["interests", 141], ["workplace", 61]] as const) {
      expect(db.expectRefusal(`update public.profiles set ${column}=repeat('x',${length}) where id='${profile}';`)).toMatch(/check constraint/);
    }
    db.sql(`insert into storage.objects(bucket_id,name) values ('pint-drops','${key}'); delete from auth.users where id='${user}';`);
    expect(db.sql(`select count(*) from storage.objects where name='${key}';`)).toBe("0");
    expect(db.sql(`select cover_object_key is null and favourite_drink is null and interests is null and workplace is null from public.profiles where id='${profile}';`)).toBe("t");
    db.sql(`insert into storage.objects(bucket_id,name) values ('pint-drops','${key}');`);
    db.applyFile(join(root, "rollback/20260809120000_0096_profile_covers_and_card_rollback.sql"));
    expect(db.sql(`select count(*) from storage.objects where name='${key}';`)).toBe("0");
    expect(db.expectRefusal(`select cover_object_key from public.profiles;`)).toMatch(/does not exist/);
    expect(db.expectRefusal(`select favourite_drink from public.profiles;`)).toMatch(/does not exist/);
  });
});
