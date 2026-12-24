import { beforeEach, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
type Failure = { table: string; op: "select" | "upsert" | "delete" };

const db = vi.hoisted(() => ({
  tables: {} as Record<string, Record<string, unknown>[]>,
  failure: null as { table: string; op: string } | null,
}));

/** One PostgREST-shaped statement over `db.tables`, failing where the test says. */
function statement(table: string) {
  let op: Failure["op"] = "select";
  let written: Row | null = null;
  let single = false;
  const filters: Array<[string, unknown]> = [];
  const matches = (row: Row) => filters.every(([column, value]) => row[column] === value);
  const settle = () => {
    if (db.failure?.table === table && db.failure.op === op) {
      return { data: null, error: { message: "canceling statement due to statement timeout", code: "57014" } };
    }
    const rows = db.tables[table] ?? [];
    if (op === "upsert" && written) {
      const next = written;
      db.tables[table] = [...rows.filter((row) => row.story_id !== next.story_id || row.moment_id !== next.moment_id), next];
      return { data: null, error: null };
    }
    if (op === "delete") {
      db.tables[table] = rows.filter((row) => !matches(row));
      return { data: null, error: null };
    }
    const found = rows.filter(matches);
    return { data: single ? found[0] ?? null : found, error: null };
  };
  const chain = {
    select: () => chain,
    eq: (column: string, value: unknown) => { filters.push([column, value]); return chain; },
    maybeSingle: () => { single = true; return chain; },
    upsert: (row: Row) => { op = "upsert"; written = row; return chain; },
    delete: () => { op = "delete"; return chain; },
    then: (resolve: (value: unknown) => unknown) => Promise.resolve(settle()).then(resolve),
  };
  return chain;
}

vi.mock("@/lib/supabase", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/supabase")>()),
  isSupabaseConfigured: () => true,
  requireSupabaseAdmin: () => ({ from: statement }),
}));
vi.mock("@/lib/pintDrops", () => ({ isLimited: async () => false }));
vi.mock("@/lib/authServer", () => ({
  callerUserId: async (request: Request) => request.headers.get("authorization")?.replace("Bearer ", "") ?? null,
}));

import { POST } from "@/app/api/night-stories/[id]/consents/route";

async function withdraw(actor = "friend") {
  const response = await POST(new Request("http://localhost/api/night-stories/story/consents", {
    method: "POST",
    headers: { authorization: `Bearer ${actor}`, "content-type": "application/json" },
    body: JSON.stringify({ momentId: "photo", status: "withdrawn" }),
  }), { params: Promise.resolve({ id: "story" }) });
  return { status: response.status, body: await response.json() };
}

beforeEach(() => {
  db.failure = null;
  db.tables = {
    night_stories: [{ id: "story", memory_id: "memory", host_editor_id: "host", status: "published", visibility: "public" }],
    night_moments: [{ id: "photo", memory_id: "memory", owner_id: "friend", kind: "photo" }],
    night_moment_consents: [{ story_id: "story", moment_id: "photo", owner_id: "friend", status: "approved" }],
    night_story_moments: [{ story_id: "story", moment_id: "photo" }],
  };
});

it.each<Failure>([
  { table: "night_story_moments", op: "delete" },
  { table: "night_moment_consents", op: "upsert" },
  { table: "night_moments", op: "select" },
  { table: "night_stories", op: "select" },
])("says a withdrawal failed when the $table $op fails, and a retry finishes it", async (failure) => {
  db.failure = failure;
  expect(await withdraw()).toMatchObject({ status: 503, body: { retryable: true } });

  db.failure = null;
  expect(await withdraw()).toMatchObject({ status: 200, body: { consent: { status: "withdrawn" } } });
  expect(db.tables.night_story_moments).toEqual([]);
  expect(db.tables.night_moment_consents).toMatchObject([{ status: "withdrawn" }]);
});

it("still refuses somebody who does not own the photo", async () => {
  expect(await withdraw("host")).toMatchObject({ status: 403 });
  expect(db.tables.night_story_moments).toHaveLength(1);
});
