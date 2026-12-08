import sharp from "sharp";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { downloadUploadedImageObject } from "@/lib/uploadedImage.server";

import { __resetMemoryRounds, memoryRoundsStore, roundsStore } from "@/lib/roundsStore";

const ROUND_ID = "11111111-1111-4111-8111-111111111111";
const CODE = "ABCD23";
const PNG = new Uint8Array(Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4//8/AAX+Av4N70a4AAAAAElFTkSuQmCC",
  "base64",
));
let rows: Record<string, unknown>[];
let uploads: string[];
let missingColumn: string | null;
let insertAttempts: number;
let objects: Set<string>;
let storedBytes: Map<string, Buffer>;
let corruptWrites: boolean;
let failedDownloads: boolean;
let deleted: string[];
let uploadBarrier: (() => Promise<void>) | null;
let insertFailure: { code: string; message: string; status: number } | null;
let loseInsertResponse: boolean;
let failReadAfterInsert: boolean;
let roundClosed: boolean;
let membersBeforeDepartedAt: boolean;
let creation: {
  round: Record<string, unknown> | null;
  members: Record<string, unknown>[];
  missFirstRead: boolean;
  failMembership: boolean;
  failMemberRead: boolean;
} | null;

function createRoundFixture(state: NonNullable<typeof creation>) {
  return (url: URL, method: string, init?: RequestInit): Response => {
    if (url.pathname === "/rest/v1/rounds") {
      if (method === "POST") {
        if (state.round) return Response.json({ code: "23505", message: "Duplicate id" }, { status: 409 });
        state.round = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return Response.json(state.round, { status: 201 });
      }
      if (state.missFirstRead) {
        state.missFirstRead = false;
        return Response.json(null);
      }
      return Response.json(state.round);
    }
    if (url.pathname === "/rest/v1/round_members") {
      if (method === "POST") {
        if (state.failMembership) return new Response(null, { status: 503 });
        const member = JSON.parse(String(init?.body)) as Record<string, unknown>;
        const exists = state.members.some((row) => row.round_id === member.round_id && row.handle === member.handle);
        if (exists && !new Headers(init?.headers).get("prefer")?.includes("resolution=ignore-duplicates")) {
          return Response.json({ code: "23505", message: "Duplicate member" }, { status: 409 });
        }
        if (!exists) {
          state.members.push(member);
        }
        return new Response(null, { status: 201 });
      }
      return state.failMemberRead ? new Response(null, { status: 503 }) : Response.json(state.members);
    }
    throw new Error(`Unexpected creation fixture path: ${url.pathname}`);
  };
}

const fixtureFetch: typeof fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.hostname !== "rounds-receipt.test") throw new Error("Unexpected fixture host");
  const method = init?.method ?? (input instanceof Request ? input.method : "GET");
  if (creation && (url.pathname === "/rest/v1/rounds" || url.pathname === "/rest/v1/round_members")) {
    return createRoundFixture(creation)(url, method, init);
  }
  if (url.pathname === "/rest/v1/rounds") {
    if (failReadAfterInsert && rows.length) return new Response(null, { status: 503 });
    return Response.json({
      id: ROUND_ID,
      code: CODE,
      title: "Friday",
      created_by_handle: "ken",
      closed_at: roundClosed ? "2026-10-28T23:00:00.000Z" : null,
    });
  }
  if (url.pathname === "/rest/v1/round_members") {
    if (membersBeforeDepartedAt && url.searchParams.get("select")?.includes("departed_at")) {
      return Response.json({ code: "42703", message: "column round_members.departed_at does not exist" }, { status: 400 });
    }
    return Response.json([{ handle: "ken", joined_at: "2026-10-28T19:00:00.000Z" }]);
  }
  if (url.pathname === "/rest/v1/round_stops") {
    return Response.json([{ id: "stop-1", venue_id: "venue-1", venue_name: "The Ship" }]);
  }
  if (url.pathname === "/rest/v1/round_spends") {
    if (method === "GET") {
      const id = url.searchParams.get("id")?.replace(/^eq\./, "");
      const selected = id ? rows.filter((row) => row.id === id) : rows;
      return Response.json(selected);
    }
    if (method !== "POST") throw new Error("Unexpected spend method");
    insertAttempts += 1;
    const row = JSON.parse(String(init?.body)) as Record<string, unknown>;
    if (missingColumn && "receipt_photo_key" in row) {
      return Response.json({ code: missingColumn, message: "Missing receipt_photo_key column" }, { status: 400 });
    }
    if (insertFailure) return Response.json(insertFailure, { status: insertFailure.status });
    if (rows.some((saved) => saved.client_ref === row.client_ref)) {
      return Response.json({ code: "23505", message: "Duplicate client_ref" }, { status: 409 });
    }
    rows.push(row);
    if (loseInsertResponse) throw new Error("Insert response lost");
    return new Response(null, { status: 201 });
  }
  if (url.pathname.startsWith("/storage/v1/object/")) {
    return fixtureStorageFetch(url, method, init);
  }
  throw new Error(`Unexpected fixture path: ${url.pathname}`);
};

async function fixtureStorageFetch(url: URL, method: string, init?: RequestInit): Promise<Response> {
  if (method === "DELETE") {
    const { prefixes } = JSON.parse(String(init?.body)) as { prefixes: string[] };
    for (const key of prefixes) {
      objects.delete(key);
      storedBytes.delete(key);
      deleted.push(key);
    }
    return Response.json([]);
  }
  if (method === "GET") {
    if (failedDownloads) return new Response(null, { status: 503 });
    const bytes = storedBytes.get(url.pathname.split("/").slice(5).join("/"));
    return bytes ? new Response(new Uint8Array(bytes), { headers: { "content-type": "image/jpeg" } }) : new Response(null, { status: 404 });
  }
  if (method !== "POST") throw new Error("Unexpected storage method");
  const body = init?.body;
  const image = body instanceof FormData
    ? [...body.values()].find((value): value is File => value instanceof File)
    : null;
  let bytes = image
    ? Buffer.from(await image.arrayBuffer())
    : Buffer.from(Buffer.from(body as Uint8Array).toString("utf8"), "utf8");
  if (corruptWrites) bytes = Buffer.from(bytes.toString("utf8"), "utf8");
  storedBytes.set(url.pathname.split("/").slice(5).join("/"), bytes);
  uploads.push(url.pathname);
  objects.add(url.pathname.split("/").slice(5).join("/"));
  await uploadBarrier?.();
  return Response.json({ Key: url.pathname });
}

beforeEach(() => {
  rows = [];
  uploads = [];
  missingColumn = null;
  insertAttempts = 0;
  objects = new Set();
  storedBytes = new Map();
  corruptWrites = false;
  failedDownloads = false;
  deleted = [];
  uploadBarrier = null;
  insertFailure = null;
  loseInsertResponse = false;
  failReadAfterInsert = false;
  roundClosed = false;
  membersBeforeDepartedAt = false;
  creation = null;
  __resetMemoryRounds();
  vi.stubEnv("SUPABASE_URL", "https://rounds-receipt.test");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "fixture-key");
  vi.stubGlobal("fetch", fixtureFetch);
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("reads Round members before the departed_at column exists", async () => {
  membersBeforeDepartedAt = true;
  const state = await roundsStore().getByCode(CODE);
  expect(state?.members).toEqual([{ handle: "ken", joinedAt: "2026-10-28T19:00:00.000Z", departedAt: null }]);
});

function spend() {
  return {
    clientRef: "billed-spend",
    payerHandle: "ken",
    recordedByHandle: "ken",
    venueId: "venue-1",
    venueName: "The Ship",
    totalGbp: 6.2,
    receipt: new File([PNG], "bill.png", { type: "image/png" }),
  };
}

it("keeps round and membership creation state across fixture requests", async () => {
  const state: NonNullable<typeof creation> = {
    round: null, members: [], missFirstRead: true,
    failMembership: false, failMemberRead: false,
  };
  const request = createRoundFixture(state);
  const roundUrl = new URL("https://rounds-receipt.test/rest/v1/rounds");
  const memberUrl = new URL("https://rounds-receipt.test/rest/v1/round_members");
  const round = { id: ROUND_ID, code: CODE, title: "Friday", created_by_handle: "ken" };
  const member = { round_id: ROUND_ID, handle: "ken" };

  expect(request(roundUrl, "POST", { body: JSON.stringify(round) }).status).toBe(201);
  expect(await request(roundUrl, "GET").json()).toBeNull();
  expect(await request(roundUrl, "GET").json()).toEqual(round);
  expect(request(roundUrl, "POST", { body: JSON.stringify(round) }).status).toBe(409);
  expect(request(memberUrl, "POST", { body: JSON.stringify(member) }).status).toBe(201);
  expect(request(memberUrl, "POST", { body: JSON.stringify(member) }).status).toBe(409);
  expect(request(memberUrl, "POST", {
    body: JSON.stringify(member), headers: { prefer: "resolution=ignore-duplicates" },
  }).status).toBe(201);
  expect(await request(memberUrl, "GET").json()).toEqual([member]);
});

it.each(["fresh", "replay", "collision"])("completes creator membership before a %s create succeeds", async (path) => {
  creation = {
    round: path === "fresh" ? null : { id: ROUND_ID, code: CODE, title: "Friday", created_by_handle: "ken" },
    members: [],
    missFirstRead: path === "collision",
    failMembership: false,
    failMemberRead: false,
  };
  const input = { id: ROUND_ID, title: "Friday", createdByHandle: "ken" };
  const result = await roundsStore().create(input);
  expect(result).toMatchObject({
    ok: true, created: path === "fresh", state: { members: [{ handle: "ken" }] },
  });
  expect(await roundsStore().create(input)).toMatchObject({ ok: true, created: false });
  expect(creation.members).toEqual([{ round_id: ROUND_ID, handle: "ken" }]);
});

it.each(["fresh", "replay", "collision"])("refuses an incomplete %s create and lets its retry finish", async (path) => {
  creation = {
    round: path === "fresh" ? null : { id: ROUND_ID, code: CODE, title: "Friday", created_by_handle: "ken" },
    members: [],
    missFirstRead: path === "collision",
    failMembership: true,
    failMemberRead: false,
  };
  const input = { id: ROUND_ID, title: "Friday", createdByHandle: "ken" };
  expect(await roundsStore().create(input)).toEqual({ ok: false, error: "error" });
  expect(creation.members).toHaveLength(0);
  creation.failMembership = false;
  expect(await roundsStore().create(input)).toMatchObject({
    ok: true, created: false, state: { members: [{ handle: "ken" }] },
  });
});

it("refuses a replay whose completed creator membership cannot be read", async () => {
  creation = {
    round: { id: ROUND_ID, code: CODE, title: "Friday", created_by_handle: "ken" },
    members: [], missFirstRead: false, failMembership: false, failMemberRead: true,
  };
  expect(await roundsStore().create({ id: ROUND_ID, title: "Friday", createdByHandle: "ken" }))
    .toEqual({ ok: false, error: "error" });
});

it("does not add a member when a replay changes the creator or title", async () => {
  creation = {
    round: { id: ROUND_ID, code: CODE, title: "Friday", created_by_handle: "ken" },
    members: [], missFirstRead: false, failMembership: false, failMemberRead: false,
  };
  for (const changed of [{ title: "Saturday", createdByHandle: "ken" }, { title: "Friday", createdByHandle: "ale" }]) {
    expect(await roundsStore().create({ id: ROUND_ID, ...changed })).toEqual({ ok: false, error: "conflict" });
  }
  expect(creation.members).toHaveLength(0);
});

it("retains the uploaded bill key on a Supabase spend and its replay", async () => {
  const store = roundsStore();
  const saved = await store.recordSpend(CODE, spend());
  expect(saved.ok).toBe(true);
  if (!saved.ok) throw new Error("Spend was not saved");
  expect(uploads).toHaveLength(1);
  const key = uploads[0]!.split("/").slice(5).join("/");
  expect(key).toMatch(new RegExp(`^venue-1/${saved.state.spends[0]?.id}/receipt-[0-9a-f-]+\\.jpg$`));
  expect(rows[0]?.receipt_photo_key).toBe(key);
  expect(saved.state.spends[0]?.receiptPhotoKey).toBe(key);
  expect(await store.getSpendById(String(saved.state.spends[0]?.id))).toMatchObject({ receiptPhotoKey: key });
  expect(await store.getSpendById("00000000-0000-4000-8000-000000000000")).toBeNull();
  expect(objects).toEqual(new Set([key]));
  expect(storedBytes.get(key)).toBeInstanceOf(Buffer);
  expect(deleted).toEqual([]);
  const replay = await store.recordSpend(CODE, spend());
  expect(replay).toMatchObject({ ok: true, created: false, state: { spends: [{ receiptPhotoKey: key }] } });
  expect(insertAttempts).toBe(1);
  expect(uploads).toHaveLength(1);
});

it.each(["42703", "PGRST204"])("saves the spend without the unavailable receipt column (%s)", async (code) => {
  missingColumn = code;
  const saved = await roundsStore().recordSpend(CODE, spend());
  expect(saved).toMatchObject({ ok: true, created: true, state: { spends: [{ totalPence: 620 }] } });
  expect(rows).toHaveLength(1);
  expect(rows[0]).not.toHaveProperty("receipt_photo_key");
  expect(insertAttempts).toBe(2);
  expect(uploads).toHaveLength(1);
  expect(objects.size).toBe(0);
  expect(deleted).toHaveLength(1);
  expect(console.log).toHaveBeenCalledWith(expect.stringContaining('"event":"rounds.receipt_column_missing"'));
});

it.each([
  { code: "23514", message: "Spend constraint refused", status: 400 },
  { code: "42501", message: "Spend permission refused", status: 403 },
  { code: "XX000", message: "Database insert failed", status: 500 },
])("removes the bill after a confirmed insert rejection ($code)", async (failure) => {
  insertFailure = failure;
  expect(await roundsStore().recordSpend(CODE, spend())).toEqual({ ok: false, error: "error" });
  expect(rows).toHaveLength(0);
  expect(uploads).toHaveLength(1);
  expect(deleted).toHaveLength(1);
  expect(objects.size).toBe(0);
});

it.each(["lost insert response", "failed read after insert"])("preserves the committed bill after a %s", async (failure) => {
  loseInsertResponse = failure === "lost insert response";
  failReadAfterInsert = failure === "failed read after insert";
  expect(await roundsStore().recordSpend(CODE, spend())).toEqual({ ok: false, error: "error" });
  expect(rows).toHaveLength(1);
  expect(objects).toEqual(new Set([rows[0]?.receipt_photo_key]));
  expect(deleted).toEqual([]);
});

it.each(["supabase", "memory", "memory with another owner"])("removes only the losing bill in a duplicate race (%s)", async (backend) => {
  const store = backend === "supabase" ? roundsStore() : memoryRoundsStore;
  let code = CODE;
  if (backend !== "supabase") {
    const created = await store.create({ title: "Friday", createdByHandle: "ken" });
    if (!created.ok) throw new Error("Round was not created");
    code = created.state.round.code;
    await store.addStop(code, { venueId: "venue-1", venueName: "The Ship", addedByHandle: "ken" });
  }
  let release!: () => void;
  const bothUploaded = new Promise<void>((resolve) => { release = resolve; });
  uploadBarrier = async () => {
    if (uploads.length === 2) release();
    await bothUploaded;
  };
  const results = await Promise.all([
    store.recordSpend(code, { ...spend(), promotionActor: "profile:ken" }),
    store.recordSpend(code, { ...spend(), promotionActor: backend === "memory with another owner" ? "profile:other" : "profile:ken" }),
  ]);
  expect(results.filter((result) => result.ok && result.created)).toHaveLength(1);
  if (backend === "memory with another owner") {
    expect(results).toContainEqual({ ok: false, error: "forbidden" });
  } else {
    expect(results.filter((result) => result.ok && !result.created)).toHaveLength(1);
  }
  const saved = await store.getByCode(code);
  expect(saved?.spends).toHaveLength(1);
  const key = saved?.spends[0]?.receiptPhotoKey;
  expect(key).toEqual(expect.any(String));
  expect(uploads).toHaveLength(2);
  expect(deleted).toHaveLength(1);
  expect(deleted).not.toContain(key);
  expect(objects).toEqual(new Set([key]));
});

// Exercise the real store, Storage SDK and image reader against the same bucket.
it("makes a Round bill readable after its Storage round trip", async () => {
  const saved = await roundsStore().recordSpend(CODE, spend());
  expect(saved.ok).toBe(true);
  if (!saved.ok) throw new Error("Spend was not saved");
  const key = saved.state.spends[0]?.receiptPhotoKey;
  expect(key).toEqual(expect.any(String));
  const image = await downloadUploadedImageObject(key!);
  expect(image).not.toBeNull();
  const metadata = await sharp(image!.bytes).metadata();
  expect(metadata).toMatchObject({ format: "jpeg", width: 1, height: 1 });
  const decoded = await sharp(image!.bytes).raw().toBuffer({ resolveWithObject: true });
  expect(decoded.info).toMatchObject({ width: 1, height: 1, channels: 3 });
  expect([...decoded.data]).toEqual([255, 255, 255]);
});


it("keeps the spend without accepting a receipt whose stored bytes are corrupt", async () => {
  corruptWrites = true;
  const saved = await roundsStore().recordSpend(CODE, spend());
  expect(saved).toMatchObject({ ok: true, created: true, state: { spends: [{ totalPence: 620 }] } });
  if (!saved.ok) throw new Error("Spend was not saved");
  expect(saved.state.spends[0]).not.toHaveProperty("receiptPhotoKey");
  expect(rows[0]?.receipt_photo_key).toBeNull();
  expect(objects.size).toBe(0);
});


it("keeps the bill when its write cannot be read back during a storage outage", async () => {
  failedDownloads = true;
  const saved = await roundsStore().recordSpend(CODE, spend());
  expect(saved.ok).toBe(true);
  if (!saved.ok) throw new Error("Spend was not saved");
  const key = saved.state.spends[0]?.receiptPhotoKey;
  expect(key).toEqual(expect.any(String));
  expect(objects).toEqual(new Set([key]));
  expect(deleted).toEqual([]);
});
it.each(["supabase", "memory"])("refuses a billed spend when the Round closes during its upload (%s)", async (backend) => {
  const store = backend === "supabase" ? roundsStore() : memoryRoundsStore;
  let code = CODE;
  if (backend === "memory") {
    const created = await store.create({ title: "Friday", createdByHandle: "ken" });
    if (!created.ok) throw new Error("Round was not created");
    code = created.state.round.code;
    await store.addStop(code, { venueId: "venue-1", venueName: "The Ship", addedByHandle: "ken" });
  }
  uploadBarrier = async () => {
    if (backend === "supabase") roundClosed = true;
    else await memoryRoundsStore.close(code, "ken");
  };
  const result = await store.recordSpend(code, {
    ...spend(),
    initialPromotionStatus: "pending",
    promotionActor: "profile:ken",
  });
  expect(result).toEqual({ ok: false, error: "closed" });
  if (backend === "supabase") expect(insertAttempts).toBe(0);
  else expect((await store.getByCode(code))?.spends).toEqual([]);
  expect(uploads).toHaveLength(1);
  expect(deleted).toHaveLength(1);
  expect(objects.size).toBe(0);
});

// The SQL guard is the final authority after the last successful app read.
it("maps the explicit atomic close refusal and removes only its new bill", async () => {
  insertFailure = { code: "P0221", message: "round_spend_round_closed", status: 400 };
  expect(await roundsStore().recordSpend(CODE, spend())).toEqual({ ok: false, error: "closed" });
  expect(insertAttempts).toBe(1);
  expect(rows).toEqual([]);
  expect(uploads).toHaveLength(1);
  expect(deleted).toHaveLength(1);
  expect(objects.size).toBe(0);
});

it.each([
  { code: "P0001", message: "round_spend_round_closed", status: 400 },
  { code: "P0221", message: "Some other database refusal", status: 400 },
])("does not mislabel another database refusal as closed ($code)", async (failure) => {
  insertFailure = failure;
  expect(await roundsStore().recordSpend(CODE, spend())).toEqual({ ok: false, error: "error" });
  expect(rows).toEqual([]);
  expect(deleted).toHaveLength(1);
  expect(objects.size).toBe(0);
});

it("keeps atomic close mapping after the supported pre-0199 receipt fallback", async () => {
  missingColumn = "PGRST204";
  insertFailure = { code: "P0221", message: "round_spend_round_closed", status: 400 };
  expect(await roundsStore().recordSpend(CODE, spend())).toEqual({ ok: false, error: "closed" });
  expect(insertAttempts).toBe(2);
  expect(rows).toEqual([]);
  expect(uploads).toHaveLength(1);
  expect(deleted).toHaveLength(1);
  expect(objects.size).toBe(0);
});

it.each(["round_members", "round_spends", "complete"])("uses matching row counts for the group tab (%s)", async table => {
  vi.stubGlobal("fetch", async (...args: Parameters<typeof fetch>) => {
    const result = await fixtureFetch(...args);
    const [input] = args;
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.pathname.endsWith("/" + table)) {
      return Response.json([], { headers: { "content-range": "*/12" } });
    }
    if (url.pathname.endsWith("/round_members")) result.headers.set("content-range", "0-0/1");
    if (url.pathname.endsWith("/round_spends")) result.headers.set("content-range", "*/0");
    return result;
  });
  const state = await roundsStore().getByCode(CODE);
  expect(state).not.toBeNull();
  expect(Boolean(state?.incompleteHistory)).toBe(table !== "complete");
});
