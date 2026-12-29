// "Ask the pub for a table" (launch plan 1 Nov 2026, section 7 item 3): the
// one route, POST and the operator's GET.
//
// The REAL contribution gate runs (resolveContributionIdentity), so the sign-in
// and handle refusals below are the gate's own answers, not a double's.
// Its stores are doubled: the session, the profile and a stored date of birth.
// The venue index, the operator's account address and the
// email seam are doubled too. The table-request store and the operator store
// are the real process-memory backends.

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { EmailMessage, EmailProvider } from "@/lib/emailProvider";

const ALICE = "a1111111-1111-4111-8111-111111111111";
const OPERATOR = "o1111111-1111-4111-8111-111111111111";
const STRANGER = "c1111111-1111-4111-8111-111111111111";
const OPERATOR_ADDRESS = "landlord@thecrown.example";

const state = vi.hoisted(() => ({
  caller: null as string | null,
  authUnavailable: false,
  profiles: new Map<string, { id: string; handle: string }>(),
  dateOfBirth: new Map<string, string>(),
  addresses: new Map<string, string>(),
  addressUnavailable: false,
  sendResult: "sent" as "sent" | "skipped" | "error",
  noProvider: false,
  send: null as EmailProvider["send"] | null,
  sent: [] as EmailMessage[],
  live: true,
}));

vi.mock("@/lib/tableRequests", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/tableRequests")>(),
  get TABLE_REQUESTS_LIVE() { return state.live; },
}));

vi.mock("@/lib/authServer", () => ({
  verifyCallerAuth: async () =>
    state.authUnavailable
      ? { status: "unavailable" }
      : state.caller
        ? { status: "verified", identity: { id: state.caller } }
        : { status: "absent" },
  callerAuthIdentity: async () => (state.caller ? { id: state.caller } : null),
}));

vi.mock("@/lib/profileStore", () => ({
  profileStore: () => ({
    getByUserId: async (userId: string) => {
      const profile = state.profiles.get(userId);
      return profile ? { ...profile, userId } : null;
    },
  }),
}));

vi.mock("@/lib/privateIdentityStore", () => ({
  privateIdentityStore: () => ({
    read: async (userId: string) => {
      const dateOfBirth = state.dateOfBirth.get(userId);
      return dateOfBirth ? { dateOfBirth } : null;
    },
  }),
}));

vi.mock("@/lib/identityHandleStore", () => ({
  identityHandleStore: () => ({ resolve: async () => null }),
}));

vi.mock("@/lib/venueAliases", () => ({
  storedVenueIds: async (id: string) => [id],
  resolveCanonicalVenueId: async (id: string) => id,
}));

vi.mock("@/lib/venueIndex", () => ({
  lookupCanonicalVenue: async (id: string) => {
    if (id === "venue-down") return { status: "unavailable", canonicalId: id };
    if (id === "venue-lamb") {
      return { status: "found", canonicalId: id, venue: { id, name: "The Lamb", borough: "Camden", lat: 51.5, lng: -0.1, kind: "pub" } };
    }
    if (id === "venue-crown") {
      return { status: "found", canonicalId: id, venue: { id, name: "The Crown", borough: "Camden", lat: 51.5, lng: -0.1, kind: "pub" } };
    }
    if (id === "venue-restaurant") {
      return { status: "found", canonicalId: id, venue: { id, name: "Supper Room", borough: "Soho", lat: 51.5, lng: -0.1, kind: "restaurant" } };
    }
    return { status: "unknown", canonicalId: id };
  },
}));

vi.mock("@/lib/operatorAccountAddress.server", () => ({
  operatorAccountAddress: vi.fn(async (accountId: string) => {
    if (state.addressUnavailable) throw new Error("Auth unavailable");
    return state.addresses.get(accountId) ?? null;
  }),
}));

vi.mock("@/lib/emailProvider", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/emailProvider")>();
  return {
    ...actual,
    selectEmailProvider: () => state.noProvider ? actual.noopEmailProvider : ({
      send: async (messages: readonly EmailMessage[]) => {
        state.sent.push(...messages);
        if (state.send) return state.send(messages);
        return messages.map((message) => ({ to: message.to, status: state.sendResult }));
      },
    }),
  };
});

import { GET, PATCH, POST } from "@/app/api/table-requests/route";
import * as operatorAccounts from "@/lib/operatorAccountAddress.server";
import { __resetPintDrops } from "@/lib/pintDrops";
import { londonClockInstant } from "@/lib/londonWallTime";
import { memoryOperatorProposalStore } from "@/lib/operatorProposalsStore";
import { londonCalendarDate } from "@/lib/privateIdentity";
import { __resetTableRequests, memoryTableRequestsStore, tableFloor } from "@/lib/tableRequestsStore";
import { venueAreasStore } from "@/lib/venueAreasStore";
import { __resetVenueOperators, memoryVenueOperatorStore } from "@/lib/venueOperatorsStore";

const TOMORROW = londonCalendarDate(Date.now() + 24 * 60 * 60 * 1000);
const DAY_AFTER_TOMORROW = londonCalendarDate(Date.now() + 48 * 60 * 60 * 1000);
const SAM_CONTACT = "sam.crew@example.com";

let ipCounter = 0;
function nextIp(): string {
  ipCounter += 1;
  return `198.51.100.${ipCounter % 250}`;
}

function request(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    venueId: "venue-crown",
    name: "Sam",
    partySize: 8,
    date: TOMORROW,
    time: "19:30",
    note: "A birthday, nothing loud.",
    contact: { kind: "email", value: SAM_CONTACT },
    ...overrides,
  };
}

function post(body: unknown): Request {
  return new Request("http://localhost/api/table-requests", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": nextIp() },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

function read(venueId: string): Request {
  return new Request(`http://localhost/api/table-requests?venueId=${venueId}`, {
    headers: { "x-forwarded-for": nextIp() },
  });
}

async function verifyOperator(accountId: string, venueId: string, open = true): Promise<void> {
  const claim = await memoryVenueOperatorStore.claim({
    accountId,
    venueId,
    evidenceKind: "phone",
    evidenceNote: "Ring the bar.",
  });
  await memoryVenueOperatorStore.setState(claim.id, "verified", claim.createdAt);
  await venueAreasStore().add(venueId, "Main", 12);
  if (open) await tableFloor.change(venueId, { type: "open", revision: 0, operator: accountId });
}

function withHandle(userId: string, handle: string): void {
  state.profiles.set(userId, { id: `profile-${handle}`, handle });
}

beforeEach(async () => {
  __resetTableRequests();
  __resetVenueOperators();
  __resetPintDrops();
  state.caller = ALICE;
  state.authUnavailable = false;
  state.profiles.clear();
  state.dateOfBirth.clear();
  state.addresses.clear();
  state.addressUnavailable = false;
  state.send = null;
  state.sent.length = 0;
  state.sendResult = "sent";
  state.noProvider = false;
  state.live = true;
  withHandle(ALICE, "alice");
  withHandle(OPERATOR, "landlord");
  withHandle(STRANGER, "stranger");
  state.addresses.set(OPERATOR, OPERATOR_ADDRESS);
});

describe("POST /api/table-requests: who may ask", () => {
  it("sends nothing until pubs join, even to a pub with a verified operator", async () => {
    await verifyOperator(OPERATOR, "venue-crown");
    state.live = false;
    const response = await POST(post(request()));
    expect([response.status, await response.json()]).toEqual([200, { outcome: "not_sent" }]);
    expect(state.sent).toHaveLength(0);
  });

  it("answers 401 in the envelope to a signed-out request and sends nothing", async () => {
    state.caller = null;
    const response = await POST(post(request()));
    expect(response.status).toBe(401);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toMatchObject({ code: "UNAUTHENTICATED", retryable: false, status: "sign_in_required" });
    expect(typeof body.error).toBe("string");
    expect(state.sent).toHaveLength(0);
  });
});

describe("POST /api/table-requests: what a request must say", () => {

  it.each([
    ["partySize", { partySize: 5 }],
    ["partySize", { partySize: 21 }],
    ["partySize", { partySize: 7.5 }],
    ["name", { name: "   " }],
    ["date", { date: "2026-02-30" }],
    ["date", { date: "2020-01-01" }],
    ["time", { time: "25:00" }],
    ["time", { time: "7pm" }],
    ["contact", { contact: { kind: "email", value: "not-an-address" } }],
    ["contact", { contact: { kind: "phone", value: "call me" } }],
    ["contact", { contact: { kind: "fax", value: "0207 946 0000" } }],
  ])("refuses a bad %s with the field named", async (field, overrides) => {
    const response = await POST(post(request(overrides)));
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: "INVALID_TABLE_REQUEST", details: { field } });
  });

  it("asks for a pub: an unknown id and a restaurant are refused, an index that cannot answer is a 503", async () => {
    expect((await POST(post(request({ venueId: "venue-nowhere" })))).status).toBe(400);
    expect((await POST(post(request({ venueId: "venue-restaurant" })))).status).toBe(400);
    const down = await POST(post(request({ venueId: "venue-down" })));
    expect(down.status).toBe(503);
    expect(await down.json()).toMatchObject({ retryable: true });
  });
});

describe("POST /api/table-requests: the two ways out", () => {

  it("emails a verified operator, replies to the person, and stores it for the panel", async () => {
    await verifyOperator(OPERATOR, "venue-crown");
    const response = await POST(post(request()));
    expect(response.status).toBe(201);
    const text = await response.text();
    expect(JSON.parse(text)).toEqual({ outcome: "sent" });

    expect(state.sent).toHaveLength(1);
    const message = state.sent[0]!;
    expect(message.to).toBe(OPERATOR_ADDRESS);
    expect(message.replyTo).toBe(SAM_CONTACT);
    expect(String(message.subject)).toContain("Table for 8 at The Crown");
    expect(String(message.text)).toContain("Sam would like a table for 8");
    expect(String(message.text)).toContain(`Reply by email to ${SAM_CONTACT}.`);
    expect(String(message.text)).toContain("We take no booking and no payment.");
    expect(String(message.idempotencyKey)).toMatch(/^table-request:/);

    const listed = await memoryTableRequestsStore.listEmailedForVenue("venue-crown");
    expect(listed.requests).toHaveLength(1);
    expect(listed.requests[0]).toMatchObject({ partySize: 8, delivery: "emailed", contactValue: SAM_CONTACT });
  });

  it("asks the pub once when a request is retried under its key, and again for a new key", async () => {
    await verifyOperator(OPERATOR, "venue-crown");
    const key = "test-key-aaaaaaaaaaaaaaaa";
    expect((await POST(post(request({ requestKey: key })))).status).toBe(201);
    // The answer was lost; the form sends the same request under the same key.
    const retry = await POST(post(request({ requestKey: key })));
    expect(retry.status).toBe(201);
    expect(await retry.json()).toEqual({ outcome: "sent" });
    expect(state.sent).toHaveLength(1);
    expect((await memoryTableRequestsStore.listEmailedForVenue("venue-crown")).requests).toHaveLength(1);

    expect((await POST(post(request({ requestKey: "test-key-bbbbbbbbbbbbbbbb", partySize: 9 })))).status).toBe(201);
    expect(state.sent).toHaveLength(2);
  });

  it.each(["before", "after"])("preserves a shared request when a retry fails %s its successful stamp", async (order) => {
    await verifyOperator(OPERATOR, "venue-crown");
    type Results = Awaited<ReturnType<EmailProvider["send"]>>;
    const originalSend = Promise.withResolvers<Results>();
    const retrySend = Promise.withResolvers<Results>();
    const originalStarted = Promise.withResolvers<void>();
    const retryStarted = Promise.withResolvers<void>();
    let calls = 0;
    state.send = () => {
      calls += 1;
      if (calls === 1) {
        originalStarted.resolve();
        return originalSend.promise;
      }
      retryStarted.resolve();
      return retrySend.promise;
    };
    const payload = request({ requestKey: "test-key-cccccccccccccccc" });
    const original = POST(post(payload));
    await originalStarted.promise;
    const retry = POST(post(payload));
    await retryStarted.promise;

    if (order === "before") {
      retrySend.resolve([{ to: OPERATOR_ADDRESS, status: "error" }]);
      expect((await retry).status).toBe(503);
      originalSend.resolve([{ to: OPERATOR_ADDRESS, status: "sent" }]);
      expect((await original).status).toBe(201);
    } else {
      originalSend.resolve([{ to: OPERATOR_ADDRESS, status: "sent" }]);
      expect((await original).status).toBe(201);
      retrySend.resolve([{ to: OPERATOR_ADDRESS, status: "error" }]);
      expect((await retry).status).toBe(503);
    }

    expect(await (await retry).json()).toMatchObject({ retryable: true });
    expect(state.sent.map((message) => message.idempotencyKey)).toEqual([
      state.sent[0]!.idempotencyKey,
      state.sent[0]!.idempotencyKey,
    ]);
    const stored = await memoryTableRequestsStore.listEmailedForVenue("venue-crown");
    expect(stored.requests).toHaveLength(1);
    expect(stored.requests[0]).toMatchObject({ delivery: "emailed" });
    expect((await POST(post(payload))).status).toBe(201);
    expect(calls).toBe(2);
  });

  it.each(["error", "throw"] as const)("retries a %s send with its original row and email key", async (failure) => {
    await verifyOperator(OPERATOR, "venue-crown");
    const payload = request({ requestKey: "test-key-eeeeeeeeeeeeeeee" });
    state.sendResult = failure === "throw" ? "error" : failure;
    if (failure === "throw") state.send = async () => { throw new Error("connection lost"); };
    const failed = await POST(post(payload));
    expect(failed.status).toBe(503);
    expect(await failed.json()).toMatchObject({ retryable: true });
    expect((await memoryTableRequestsStore.listEmailedForVenue("venue-crown")).requests).toEqual([]);
    state.sendResult = "sent";
    state.send = null;
    expect((await POST(post(payload))).status).toBe(201);
    expect(state.sent[1]!.idempotencyKey).toBe(state.sent[0]!.idempotencyKey);
    expect((await memoryTableRequestsStore.listForRequester(ALICE)).requests).toHaveLength(1);
  });

  it.each(["operator", "address", "provider"])("never sends a terminal negative key after its %s recovers", async (change) => {
    await verifyOperator(OPERATOR, "venue-crown");
    if (change === "operator") vi.spyOn(memoryVenueOperatorStore, "verifiedOperatorAccountIds").mockResolvedValueOnce([]);
    if (change === "address") state.addresses.clear();
    if (change === "provider") state.noProvider = true;
    const payload = request({ requestKey: "test-key-negative-replay-2749" });
    const negative = await POST(post(payload));
    expect(await negative.json()).toEqual({ outcome: "not_sent" });
    await verifyOperator(OPERATOR, "venue-crown");
    state.addresses.set(OPERATOR, OPERATOR_ADDRESS);
    state.noProvider = false;
    const retry = await POST(post(payload));
    expect(retry.status).toBe(200);
    expect(await retry.json()).toEqual({ outcome: "not_sent" });
    expect(state.sent).toHaveLength(0);
    expect((await memoryTableRequestsStore.listEmailedForVenue("venue-crown")).requests).toEqual([]);
  });

  it("does not send to a partial audience when another address lookup is unavailable", async () => {
    await verifyOperator(OPERATOR, "venue-crown");
    await verifyOperator(STRANGER, "venue-crown");
    const address = vi.mocked(operatorAccounts.operatorAccountAddress)
      .mockImplementation(async (id) => {
        if (id === STRANGER) throw new Error("Auth unavailable");
        return OPERATOR_ADDRESS;
      });
    try {
      const response = await POST(post(request({ requestKey: "test-key-iiiiiiiiiiiiiiii" })));
      expect(response.status).toBe(503);
      expect(await response.json()).toMatchObject({ retryable: true });
      expect(state.sent).toHaveLength(0);
      expect((await memoryTableRequestsStore.listForRequester(ALICE)).requests).toMatchObject([{ delivery: "resolving" }]);
    } finally {
      address.mockRestore();
    }
  });

  it.each(["error", "stamp"])("does not resend an old pending attempt after a %s failure", async (failure) => {
    await verifyOperator(OPERATOR, "venue-crown");
    const payload = request({ requestKey: "test-key-llllllllllllllll", date: DAY_AFTER_TOMORROW });
    const stamp = failure === "stamp"
      ? vi.spyOn(memoryTableRequestsStore, "markEmailed").mockRejectedValue(new Error("stamp unavailable"))
      : null;
    const clock = vi.spyOn(Date, "now");
    const start = Date.now();
    try {
      state.sendResult = failure === "error" ? "error" : "sent";
      expect((await POST(post(payload))).status).toBe(failure === "error" ? 503 : 201);
      stamp?.mockRestore();
      clock.mockReturnValue(start + 24 * 60 * 60 * 1000);
      state.sendResult = "sent";
      const response = await POST(post(payload));
      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({ code: "TABLE_DELIVERY_UNCERTAIN", retryable: false });
      expect(state.sent).toHaveLength(1);
      expect((await memoryTableRequestsStore.listForRequester(ALICE)).requests).toHaveLength(1);
    } finally {
      stamp?.mockRestore();
      clock.mockRestore();
    }
  });

  it("does not replay another account's success for the same key", async () => {
    await verifyOperator(OPERATOR, "venue-crown");
    const payload = request({ requestKey: "test-key-oooooooooooooooo" });
    expect((await POST(post(payload))).status).toBe(201);
    state.caller = STRANGER;
    expect((await POST(post(payload))).status).toBe(201);
    expect(state.sent).toHaveLength(2);
    expect(state.sent[1]!.idempotencyKey).not.toBe(state.sent[0]!.idempotencyKey);
    expect((await memoryTableRequestsStore.listForRequester(ALICE)).requests).toHaveLength(1);
    expect((await memoryTableRequestsStore.listForRequester(STRANGER)).requests).toHaveLength(1);
  });

  it("puts a phone contact in the body and sets no Reply-To", async () => {
    await verifyOperator(OPERATOR, "venue-crown");
    const response = await POST(post(request({ contact: { kind: "phone", value: "+44 7700 900123" } })));
    expect(response.status).toBe(201);
    expect(state.sent[0]!.replyTo).toBeUndefined();
    expect(String(state.sent[0]!.text)).toContain("Reply by phone on +447700900123.");
  });

  it("treats a keyless send (skipped) as not sent, and keeps no row for the panel", async () => {
    await verifyOperator(OPERATOR, "venue-crown");
    state.sendResult = "skipped";
    const response = await POST(post(request()));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ outcome: "not_sent" });
    expect(state.sent).toHaveLength(1);
    expect((await memoryTableRequestsStore.listEmailedForVenue("venue-crown")).requests).toHaveLength(0);
  });

  it("never emails a pending, rejected or other pub's operator", async () => {
    const pending = await memoryVenueOperatorStore.claim({
      accountId: STRANGER,
      venueId: "venue-crown",
      evidenceKind: "phone",
      evidenceNote: "Trust me.",
    });
    expect(pending.verificationState).toBe("pending");
    state.addresses.set(STRANGER, "stranger@example.com");
    await verifyOperator(OPERATOR, "venue-elsewhere");
    const response = await POST(post(request()));
    expect(await response.json()).toEqual({ outcome: "not_sent" });
    expect(state.sent).toHaveLength(0);
  });

  it("never echoes a contact: neither the operator's address nor the person's own", async () => {
    await verifyOperator(OPERATOR, "venue-crown");
    for (const sendResult of ["sent", "skipped"] as const) {
      state.sendResult = sendResult;
      const response = await POST(post(request()));
      const text = await response.text();
      expect(text).not.toContain(OPERATOR_ADDRESS);
      expect(text).not.toContain(SAM_CONTACT);
      expect(text).not.toContain(OPERATOR);
      expect(text).not.toContain(ALICE);
    }
  });
});

describe("POST /api/table-requests: the rate limit", () => {
  it("refuses the fifth request in an hour from one account, in the envelope", async () => {
    for (let i = 0; i < 4; i += 1) {
      expect((await POST(post(request()))).status, `request ${i + 1}`).toBe(200);
    }
    const limited = await POST(post(request()));
    expect(limited.status).toBe(429);
    expect(await limited.json()).toMatchObject({ code: "RATE_LIMITED", retryable: true });
  });
});

describe("GET /api/table-requests: the operator panel's read", () => {
  it("lists the pub's emailed requests to its verified operator, without an account id", async () => {
    await verifyOperator(OPERATOR, "venue-crown");
    expect((await POST(post(request()))).status).toBe(201);
    state.caller = OPERATOR;
    const response = await GET(read("venue-crown"));
    expect(response.status).toBe(200);
    const body = (await response.json()) as { status: string; requests: Array<Record<string, unknown>> };
    expect(body.status).toBe("ready");
    expect(body.requests).toHaveLength(1);
    expect(body).toMatchObject({
      brief: { days: expect.arrayContaining([{ date: TOMORROW, requests: 1, seats: 8 }]) },
    });
    expect(body.requests[0]).toMatchObject({ name: "Sam", partySize: 8, contactKind: "email", contactValue: SAM_CONTACT });
    expect(JSON.stringify(body)).not.toContain(ALICE);
    expect(body.requests[0]).not.toHaveProperty("requesterUserId");
  });

  it("refuses a signed-out reader, a stranger and another pub's operator", async () => {
    await verifyOperator(OPERATOR, "venue-crown");
    await POST(post(request()));
    state.caller = null;
    expect((await GET(read("venue-crown"))).status).toBe(401);
    state.caller = STRANGER;
    const stranger = await GET(read("venue-crown"));
    expect(stranger.status).toBe(403);
    expect(await stranger.text()).not.toContain(SAM_CONTACT);
    await verifyOperator(STRANGER, "venue-elsewhere");
    expect((await GET(read("venue-crown"))).status).toBe(403);
  });
});

it("needs the pub's opt-in before sending and only lets the person who asked cancel", async () => {
  __resetTableRequests();
  await verifyOperator(OPERATOR, "venue-crown", false);
  expect(await (await POST(post(request()))).json()).toEqual({ outcome: "not_sent" });
  expect(state.sent).toHaveLength(0);
  const toggle = () => PATCH(post({ venueId: "venue-crown", floor: { type: "open", revision: 0 } }));
  expect((await PATCH(post("42"))).status).toBe(400);
  expect((await PATCH(post({ venueId: "venue-crown", floor: { type: "withdraw", requester: ALICE } }))).status).toBe(400);
  expect((await toggle()).status).toBe(403);
  state.caller = OPERATOR;
  expect((await toggle()).status).toBe(200);
  expect((await toggle()).status).toBe(409);
  state.caller = ALICE;
  expect((await POST(post(request()))).status).toBe(201);
  const guest = async () => (await GET(read("venue-crown&guest=1"))).json();
  const mine = await guest();
  expect(mine).toMatchObject({ open: true, requests: [{ outcome: null, partySize: 8 }] });
  expect(JSON.stringify(mine)).not.toContain(SAM_CONTACT);
  const id = mine.requests[0].id;
  const cancel = () => PATCH(post({ venueId: "venue-crown", withdraw: id }));
  const area = await venueAreasStore().add("venue-crown", "Dining room", 8);
  state.caller = OPERATOR;
  const wait = () => PATCH(post({ venueId: "venue-crown", id, from: null, to: "waitlisted" }));
  expect((await wait()).status).toBe(200);
  const confirm = () => PATCH(post({ venueId: "venue-crown", floor: { type: "confirm", id, areaId: area!.id, from: "waitlisted", revision: 1 } }));
  expect((await confirm()).status).toBe(200);
  expect((await confirm()).status).toBe(409);
  state.caller = ALICE;
  // A live confirmation must outlast the account export's newest 200 rows.
  const newer = Date.now() + 1000;
  for (let i = 0; i < 201; i++) {
    const pending = await memoryTableRequestsStore.create({ venueId: i ? "venue-elsewhere" : "venue-crown",
      requesterUserId: ALICE, name: "Sam", partySize: 8, date: TOMORROW, time: "19:00", note: null, contactKind: "email", contactValue: SAM_CONTACT }, newer + i);
    if (i) await memoryTableRequestsStore.markEmailed(pending.id, newer + i);
  }
  expect((await memoryTableRequestsStore.listForRequester(ALICE)).requests).toHaveLength(200);
  const reply = await guest();
  expect(reply).toMatchObject({ requests: [{ outcome: "accepted", confirmed: true }] });
  expect(JSON.stringify(reply)).not.toContain(area!.id);
  state.caller = STRANGER;
  expect(await guest()).toEqual({ open: true, requests: [] });
  expect((await cancel()).status).toBe(409);
  state.caller = ALICE;
  expect((await cancel()).status).toBe(200);
  expect(await guest()).toMatchObject({ requests: [{ outcome: "cancelled" }] });
});

it.each(["read", "confirm"])("refuses a %s if the operator loses access during the request", async action => {
  const venueId = "venue-crown";
  await verifyOperator(OPERATOR, venueId);
  await verifyOperator(STRANGER, venueId, false);
  expect((await POST(post(request()))).status).toBe(201);
  const id = (await memoryTableRequestsStore.listForRequester(ALICE)).requests[0]!.id;
  const claim = (await memoryVenueOperatorStore.getForAccountVenue(OPERATOR, venueId))!;
  state.caller = OPERATOR;
  const check = vi.spyOn(memoryVenueOperatorStore, "isVerifiedOperator").mockImplementationOnce(async () => {
    await memoryVenueOperatorStore.setState(claim.id, "revoked", claim.createdAt);
    return true;
  });
  try {
    if (action === "read") {
      const refused = await GET(read(venueId));
      expect(refused.status).toBe(403);
      expect(await refused.text()).not.toContain(SAM_CONTACT);
      state.caller = STRANGER;
      expect(await (await GET(read(venueId))).text()).toContain(SAM_CONTACT);
      return;
    }
    const area = await venueAreasStore().add(venueId, "Race room", 8);
    const confirm = () => PATCH(post({ venueId, floor: { type: "confirm", operator: STRANGER, id, areaId: area!.id, from: null } }));
    expect((await confirm()).status).toBe(409);
    expect(await memoryTableRequestsStore.findForRequester(id, ALICE)).toMatchObject({ outcome: null, areaId: null });
    state.caller = STRANGER;
    expect((await confirm()).status).toBe(200);
  } finally {
    check.mockRestore();
  }
});

it("never treats a lost session on a guest reload as an empty list of bookings", async () => {
  await verifyOperator(OPERATOR, "venue-crown");
  state.caller = null;
  expect((await GET(read("venue-crown&guest=1&mine=1"))).status).toBe(401);
  expect(await (await GET(read("venue-crown&guest=1"))).json()).toEqual({ open: true, requests: [] });
});

it("keeps an old operator note private until the pub explicitly confirms seats", async () => {
  const venueId = "venue-crown";
  await verifyOperator(OPERATOR, venueId);
  const area = await venueAreasStore().add(venueId, "Legacy room", 8);
  expect((await POST(post(request()))).status).toBe(201);
  const id = (await memoryTableRequestsStore.listForRequester(ALICE)).requests[0]!.id;
  await memoryTableRequestsStore.answer(id, venueId, OPERATOR, null, "accepted");
  expect(await memoryTableRequestsStore.hold(id, venueId, OPERATOR, null, area!.id, 1)).not.toBeNull();
  const guest = async () => (await GET(read("venue-crown&guest=1"))).json();
  expect(await guest()).toMatchObject({ requests: [{ outcome: null, confirmed: false }] });
  state.caller = OPERATOR;
  const listed = async () => (await (await GET(read(venueId))).json()).requests[0];
  const seen = await listed();
  const confirm = () => PATCH(post({ venueId, floor: { type: "confirm", id, areaId: area!.id, from: "accepted", revision: seen.revision } }));
  expect((await confirm()).status).toBe(200);
  expect((await confirm()).status).toBe(409);
  const stale = (to: string) => PATCH(post({ venueId, id, from: "accepted", to, revision: seen.revision }));
  for (const to of ["waitlisted", "declined", "cancelled"]) expect((await stale(to)).status).toBe(409);
  const current = await listed();
  expect(current.revision).toBe(seen.revision + 1);
  state.caller = ALICE;
  expect(await guest()).toMatchObject({ requests: [{ outcome: "accepted", confirmed: true }] });
  expect(await memoryTableRequestsStore.hold(id, venueId, OPERATOR, area!.id, null, seen.revision)).toBeNull();
  expect(await memoryTableRequestsStore.hold(id, venueId, OPERATOR, area!.id, null, current.revision)).not.toBeNull();
  expect(await memoryTableRequestsStore.hold(id, venueId, OPERATOR, null, area!.id, current.revision + 1)).not.toBeNull();
  expect(await guest()).toMatchObject({ requests: [{ outcome: null, confirmed: false }] });
});

it("ends opt-in with the verified claim and requires the next operator to enable requests", async () => {
  const venueId = "venue-crown";
  await verifyOperator(OPERATOR, venueId);
  const claim = (await memoryVenueOperatorStore.getForAccountVenue(OPERATOR, venueId))!;
  expect(await memoryVenueOperatorStore.setState(claim.id, "revoked", claim.createdAt)).toBe(true);
  const next = await memoryVenueOperatorStore.claim({ accountId: STRANGER, venueId, evidenceKind: "phone", evidenceNote: "New operator" });
  await memoryVenueOperatorStore.setState(next.id, "verified", next.createdAt);
  state.addresses.set(STRANGER, "new@example.test");
  const guest = async () => (await GET(read(venueId + "&guest=1"))).json();
  expect(await guest()).toEqual({ open: false, requests: [] });
  expect(await (await POST(post(request()))).json()).toEqual({ outcome: "not_sent" });
  expect(state.sent).toHaveLength(0);
  state.caller = STRANGER;
  const floor = (await (await GET(read(venueId))).json()).floor;
  expect(floor).toEqual({ open: false, revision: 2, parties: [] });
  const open = (revision: number) => PATCH(post({ venueId, floor: { type: "open", revision, operator: OPERATOR } }));
  expect((await open(0)).status).toBe(409);
  expect((await open(floor.revision)).status).toBe(200);
  state.caller = ALICE;
  expect((await POST(post(request()))).status).toBe(201);
  expect(state.sent.map(row => row.to)).toEqual(["new@example.test"]);
});

it("stops delivery if the claim ends while an operator address is resolving", async () => {
  const venueId = "venue-crown";
  await verifyOperator(OPERATOR, venueId);
  const claim = (await memoryVenueOperatorStore.getForAccountVenue(OPERATOR, venueId))!;
  vi.mocked(operatorAccounts.operatorAccountAddress).mockImplementationOnce(async () => {
    await memoryVenueOperatorStore.setState(claim.id, "revoked", claim.createdAt);
    return OPERATOR_ADDRESS;
  });
  expect(await (await POST(post(request()))).json()).toEqual({ outcome: "not_sent" });
  expect(state.sent).toHaveLength(0);
  expect((await memoryTableRequestsStore.listForRequester(ALICE)).requests).toHaveLength(0);
});

describe("request keys and changes at the pub", () => {
  const venue = "venue-crown";
  const submit = (extra = {}) => POST(post(request({ requestKey: "pub-turnover-aaaaaaaaaaaaaaaa", ...extra })));
  const toggle = (type: "open" | "close", revision: number) =>
    tableFloor.change(venue, { type, revision, operator: OPERATOR });

  it("replays a successful send after the pub pauses", async () => {
    await verifyOperator(OPERATOR, venue);
    expect((await submit()).status).toBe(201);
    expect(await toggle("close", 1)).toBe(true);
    expect(await (await submit()).json()).toEqual({ outcome: "sent" });
    expect(state.sent).toHaveLength(1);
  });

  it("replays a refusal after the pub opens without storing guest contact details", async () => {
    await verifyOperator(OPERATOR, venue, false);
    expect(await (await submit()).json()).toEqual({ outcome: "not_sent" });
    expect(await toggle("open", 0)).toBe(true);
    const lookup = vi.spyOn(memoryVenueOperatorStore, "verifiedOperatorAccountIds").mockRejectedValueOnce(new Error("Unavailable"));
    try {
      expect(await (await submit()).json()).toEqual({ outcome: "not_sent" });
      expect(lookup).not.toHaveBeenCalled();
    } finally {
      lookup.mockRestore();
    }
    expect(state.sent).toHaveLength(0);
    expect((await memoryTableRequestsStore.listForRequester(ALICE)).requests).toEqual([]);
  });

  it("never redirects a pending attempt to changed details, a different pub or a later opt-in", async () => {
    await verifyOperator(OPERATOR, venue);
    await verifyOperator(STRANGER, "venue-lamb");
    state.addresses.set(STRANGER, "new@example.test");
    state.sendResult = "error";
    expect((await submit()).status).toBe(503);
    state.sendResult = "sent";
    expect((await submit({ name: "Different guest" })).status).toBe(409);
    expect((await submit({ venueId: "venue-lamb" })).status).toBe(409);
    expect(await toggle("close", 1)).toBe(true);
    expect(await toggle("open", 2)).toBe(true);
    const stopped = await submit();
    expect(stopped.status).toBe(409);
    expect(await stopped.json()).toMatchObject({ code: "TABLE_DELIVERY_UNCERTAIN", retryable: false });
    expect(state.sent).toHaveLength(1);
  });

  it("keeps guest replies but withholds seating when the floor read fails", async () => {
    await verifyOperator(OPERATOR, venue);
    expect((await submit()).status).toBe(201);
    const floor = vi.spyOn(tableFloor, "read").mockRejectedValue(new Error("Offline"));
    try {
      const guest = await GET(read(venue + "&guest=1&mine=1"));
      expect(await guest.json()).toMatchObject({ open: false, requests: [{ partySize: 8 }] });
      state.caller = OPERATOR;
      expect(await (await GET(read(venue))).json()).toMatchObject({ status: "degraded" });
      floor.mockResolvedValueOnce(undefined);
      expect(await (await GET(read(venue))).json()).toMatchObject({ status: "ready", requests: [{ privateOnly: true }] });
    } finally {
      floor.mockRestore();
    }
  });

  it("uses only the remaining stay when moving a party", async () => {
    await verifyOperator(OPERATOR, venue);
    const area = (await venueAreasStore().add(venue, "Darts", 8))!;
    for (const time of ["18:00", "19:30"]) {
      expect((await POST(post(request({ time })))).status).toBe(201);
      const row = (await memoryTableRequestsStore.listForRequester(ALICE)).requests.find(r => r.time === time)!;
      await memoryTableRequestsStore.answer(row.id, venue, OPERATOR, null, "accepted");
      const move = () => memoryTableRequestsStore.hold(row.id, venue, OPERATOR, null, area.id, 1);
      if (time === "18:00") expect(await move()).not.toBeNull();
      else {
        expect(await move()).toBeNull();
        const clock = vi.spyOn(Date, "now").mockReturnValue(londonClockInstant(TOMORROW, "20:15")!);
        try { expect(await move()).not.toBeNull(); } finally { clock.mockRestore(); }
      }
    }
  });

  it("keeps attendance open for staff after a guest's stay ends", async () => {
    await verifyOperator(OPERATOR, venue);
    expect((await submit({ time: "12:00" })).status).toBe(201);
    const [{ id }] = (await (await GET(read(venue + "&guest=1&mine=1"))).json()).requests;
    const early = londonClockInstant(TOMORROW, "11:59")!;
    expect(await memoryTableRequestsStore.answer(id, venue, OPERATOR, null, "came", 0, early)).toBeNull();
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.parse(TOMORROW + "T17:00:00Z"));
    try {
      expect((await PATCH(post({ venueId: venue, withdraw: id }))).status).toBe(409);
      const mine = await (await GET(read(venue + "&guest=1&mine=1"))).json();
      expect(mine.requests).toMatchObject([{ id, outcome: null, ended: true }]);
      clock.mockReturnValue(londonClockInstant(TOMORROW, "14:15")!);
      const show = vi.spyOn(memoryOperatorProposalStore, "listAcceptedForVenue").mockResolvedValue([{
        id: "match", venueId: venue, accountId: OPERATOR, status: "accepted", type: "event", createdAt: "",
        payload: { screening: "match", title: "Match", onDate: TOMORROW, startsAt: "12:00 London time" },
      }]);
      try {
        const during = await (await GET(read(venue + "&guest=1&mine=1"))).json();
        expect(during.requests[0]).toMatchObject({ id, cancellationClosed: true });
        expect(during.requests[0].ended).toBeFalsy();
        expect((await PATCH(post({ venueId: venue, withdraw: id }))).status).toBe(409);
      } finally { show.mockRestore(); }
    } finally {
      clock.mockRestore();
    }
  });

  it("stops delivery when the address changes during the same attempt", async () => {
    await verifyOperator(OPERATOR, venue);
    vi.mocked(operatorAccounts.operatorAccountAddress).mockResolvedValueOnce("obsolete@example.test");
    expect((await submit()).status).toBe(409);
    expect(state.sent).toHaveLength(0);
  });

  it("stops an uncertain retry when an operator changes address", async () => {
    await verifyOperator(OPERATOR, venue);
    state.sendResult = "error";
    expect((await submit()).status).toBe(503);
    state.addresses.set(OPERATOR, "changed@example.test");
    state.sendResult = "sent";
    expect((await submit()).status).toBe(409);
    expect(state.sent).toHaveLength(1);
  });

  it("rechecks the deadline after the last audience lookup", async () => {
    await verifyOperator(OPERATOR, venue);
    state.sendResult = "error";
    const start = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(start);
    const original = tableFloor.audience;
    const audience = vi.spyOn(tableFloor, "audience");
    try {
      expect((await submit({ date: DAY_AFTER_TOMORROW })).status).toBe(503);
      state.sendResult = "sent";
      clock.mockReturnValue(start + 23 * 3600000 - 100);
      audience.mockImplementationOnce(original).mockImplementationOnce(async (...args) => {
        clock.mockReturnValue(start + 23 * 3600000);
        return original(...args);
      });
      expect((await submit({ date: DAY_AFTER_TOMORROW })).status).toBe(409);
      expect(state.sent).toHaveLength(1);
    } finally {
      audience.mockRestore();
      clock.mockRestore();
    }
  });

  it("refuses the old audience when a second operator loses verification during address lookup", async () => {
    await verifyOperator(OPERATOR, venue);
    await verifyOperator(STRANGER, venue);
    const second = (await memoryVenueOperatorStore.getForAccountVenue(STRANGER, venue))!;
    const lookup = vi.mocked(operatorAccounts.operatorAccountAddress).mockImplementation(async id => {
      if (id !== STRANGER) return OPERATOR_ADDRESS;
      await memoryVenueOperatorStore.setState(second.id, "revoked", second.createdAt);
      return "departed@example.test";
    });
    try {
      await submit();
      expect(state.sent).toHaveLength(0);
      expect((await tableFloor.read(venue))?.open).toBe(true);
    } finally {
      lookup.mockRestore();
    }
  });
});
