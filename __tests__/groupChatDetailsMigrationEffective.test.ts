import { readdirSync } from "node:fs";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { asBrowserRole, asServiceRole, postgresSkipReason, startPostgres, type PostgresSession } from "./helpers/postgres";

const migrations = join(process.cwd(), "supabase/migrations");
const forward = "20261125230000_0278_group_chat_details.sql";
const group = "99999999-0000-4000-8000-000000000002";
const photo = "aaaaaaaa-0000-4000-8000-000000000001";
const owner = "77777777-0000-4000-8000-000000000001";
const member = "77777777-0000-4000-8000-000000000002";
const leaver = "77777777-0000-4000-8000-000000000003";
const stranger = "77777777-0000-4000-8000-000000000004";
const skipReason = postgresSkipReason();
let database: PostgresSession;

function rename(handle: string, title: string): string {
  return `public.update_group_chat_details('${group}', '${handle}', '${title}', false, null)`;
}

beforeAll(async () => {
  if (skipReason) return;
  database = await startPostgres({ label: "group-chat-details", database: "pubmax_group_details" });
  database.applyFile(join(process.cwd(), "scripts/rls/session-fixture.sql"));
  for (const path of readdirSync(migrations).filter((name) => name.endsWith(".sql") && name < forward).sort()) {
    database.applyFile(join(migrations, path));
  }
  database.sql(`
    insert into auth.users (id) values ('${owner}'), ('${member}'), ('${leaver}'), ('${stranger}');
    insert into public.profiles (id, user_id, handle) values
      ('${owner}', '${owner}', 'ken'), ('${member}', '${member}', 'sam'),
      ('${leaver}', '${leaver}', 'jen'), ('${stranger}', '${stranger}', 'mal');
    insert into public.conversations (id, kind, title) values ('${group}', 'group', 'Friday');
    insert into public.conversation_members (conversation_id, handle, role, left_at) values
      ('${group}', 'ken', 'owner', null), ('${group}', 'sam', 'member', null), ('${group}', 'jen', 'member', now());
    insert into public.messages (conversation_id, sender_handle, body) values ('${group}', 'ken', 'Hello');
  `);
}, 240_000);

afterAll(async () => { await database?.stop(); });

describe.skipIf(skipReason !== null)("0278 group chat details", () => {
  it("adds a private, atomic details change and removes the feature on rollback", async () => {
    const nameChange = rename("sam", "Saturday");
    const readPhoto = `select group_photo_generation from public.conversations where id = '${group}';`;
    const photoChange = `public.update_group_chat_details('${group}', 'sam', null, true, '${photo}')`;
    expect((await database.attempt(asServiceRole(`select * from ${nameChange};`))).said).toMatch(/does not exist/i);

    database.applyFile(join(migrations, forward));
    for (const handle of ["jen", "mal"]) {
      expect(database.sql(asServiceRole(`select count(*) from ${rename(handle, "Denied")};`))).toBe("0");
    }
    expect((await database.attempt(asBrowserRole("authenticated", member, `select * from ${nameChange};`))).said)
      .toMatch(/permission denied/i);
    expect((await database.attempt(asBrowserRole("authenticated", member,
      `update public.conversations set title = 'Bypass' where id = '${group}';`,
    ))).said).toMatch(/permission denied/i);

    expect(database.sql(asServiceRole(`select event->>'body' from ${nameChange};`)))
      .toBe("renamed the group to “Saturday”.");
    expect(database.sql(asServiceRole(`select event is null from ${nameChange};`))).toBe("t");
    expect(database.sql(asServiceRole(`select event->>'body' from ${photoChange};`)))
      .toBe("changed the group photo.");
    expect(database.sql(asBrowserRole("authenticated", owner, readPhoto))).toBe(photo);
    expect(database.sql(asBrowserRole("authenticated", member, readPhoto))).toBe(photo);
    expect(database.sql(asBrowserRole("authenticated", leaver, readPhoto))).toBe("");
    expect(database.sql(asBrowserRole("authenticated", stranger, readPhoto))).toBe("");
    expect((await database.attempt(asBrowserRole("anon", null, readPhoto))).said).toMatch(/permission denied/i);
    expect(database.sql(asServiceRole(`select count(*) from public.messages where conversation_id = '${group}' and group_event;`))).toBe("2");
    expect((await database.attempt(asBrowserRole("authenticated", member,
      `select group_event from public.messages where conversation_id = '${group}';`,
    ))).said).toMatch(/permission denied/i);
    const events = `select count(id) from public.messages where conversation_id = '${group}' and body <> 'Hello';`;
    expect(database.sql(asBrowserRole("authenticated", member, events))).toBe("2");
    expect(database.sql(asBrowserRole("authenticated", leaver, events))).toBe("0");
    expect(database.sql(asBrowserRole("authenticated", stranger, events))).toBe("0");
    const remove = `public.update_group_chat_details('${group}', 'ken', null, true, null)`;
    expect(database.sql(asServiceRole(`select previous_photo_generation from ${remove};`))).toBe(photo);
    expect(database.sql(asBrowserRole("authenticated", owner, readPhoto))).toBe("");

    database.applyFile(join(migrations, "rollback/20261125230000_0278_group_chat_details_rollback.sql"));
    expect((await database.attempt(asServiceRole(`select * from ${nameChange};`))).said).toMatch(/does not exist/i);
    expect((await database.attempt(readPhoto)).said).toMatch(/does not exist/i);
    expect(database.sql(`select title from public.conversations where id = '${group}';`)).toBe("Saturday");
    expect(database.sql(`select body from public.messages where conversation_id = '${group}';`)).toBe("Hello");
  });
});
