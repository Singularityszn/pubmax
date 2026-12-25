// Launch plan P0 item 7: the host loop on an open crawl can be measured.
//
// Three browser events mark the loop's steps (opened, asked, let in), and one
// server-minted receipt carries the night's arrived count as a band. The band
// is the launch metric: hosted nights where 4 or more guests arrived.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const tracked = vi.hoisted(() => vi.fn());

vi.mock("@/lib/planStore", async (original) => (await import("./helpers/planSeatAccount")).seatsActForTheirHolder(await original<typeof import("@/lib/planStore")>()));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/analytics", () => ({ trackEvent: tracked }));
vi.mock("@/lib/serverEnv", () => ({ assertServerEnv: () => {} }));
vi.mock("@/lib/supabase", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/supabase")>();
  return { ...actual, isSupabaseConfigured: () => false };
});
vi.mock("@/lib/authServer", () => ({
  callerUserId: async () => null,
  verifyCallerAuth: async (request: Request) => (await import("./helpers/inviteRsvpAccount")).testAccountVerification(request),
}));
vi.mock("@/lib/pintDrops", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/pintDrops")>();
  return { ...actual, isLimited: async () => false };
});

import { POST as EVENTS } from "@/app/api/events/route";
import { POST as JOIN } from "@/app/api/plans/[id]/join/route";
import { POST as PRESENCE } from "@/app/api/plans/[id]/presence/route";
import { sanitizeEvent } from "@/lib/analyticsEvents";
import { __resetMemoryAnalyticsReceipts } from "@/lib/analyticsReceiptStore";
import {
  type CrewPresenceStatus,
} from "@/lib/crew";
import { trackCrewArrivedReceipts } from "@/lib/hostLoopAnalytics";
import { __resetPlanCollaboration } from "@/lib/planCollaborationStore";
import { __resetMemoryPlans, memoryPlanStore, planInviteToken } from "@/lib/planStore";
import { accountWithHandle } from "./helpers/inviteRsvpAccount";

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

type Receipt = { deliveryToken: string; guestsArrived: string };

function eventIdOf(token: string): string {
  return (JSON.parse(Buffer.from(token.split(".")[0]!, "base64url").toString("utf8")) as { eventId: string }).eventId;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-12T18:00:00.000Z"));
  vi.stubEnv("POSTHOG_PROJECT_API_KEY", "");
  vi.stubEnv("NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN", "");
  __resetMemoryPlans();
  __resetPlanCollaboration();
  __resetMemoryAnalyticsReceipts();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function hostedPlan(guests: number) {
  const created = await memoryPlanStore.create({
    title: "Thursday in Soho",
    creatorName: "Host",
    startTime: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(),
    stops: [
      { venueId: "venue-1f5ygjb", venueName: "The Crown" },
      { venueId: "venue-xjf3n0", venueName: "The Railway" },
      { venueId: "venue-3h52h", venueName: "The George" },
    ],
  }, { idempotencyKey: `host-loop-${crypto.randomUUID()}` });
  if (!created.ok) throw new Error(created.error);
  const planId = created.plan.plan.id;
  const invite = await planInviteToken(planId);
  if (!invite.ok || !invite.inviteToken) throw new Error("missing invite");
  const guestTokens: string[] = [];
  for (let index = 0; index < guests; index += 1) {
    const account = await accountWithHandle(`guest_${index}`);
    const response = await JOIN(new Request(`http://localhost/api/plans/${planId}/join`, {
      method: "POST",
      headers: { "content-type": "application/json", "idempotency-key": `${planId}:guest-${index}`, ...account },
      body: JSON.stringify({ name: `Guest ${index + 1}`, inviteToken: invite.inviteToken }),
    }), ctx(planId));
    const body = await response.json() as { memberToken: string };
    guestTokens.push(body.memberToken);
  }
  return { planId, hostToken: created.memberToken, guestTokens };
}

async function setStatus(planId: string, memberToken: string, status: CrewPresenceStatus): Promise<Receipt[]> {
  const response = await PRESENCE(new Request(`http://localhost/api/plans/${planId}/presence`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ memberToken, status }),
  }), ctx(planId));
  expect(response.status).toBe(200);
  const body = await response.json() as { crew: unknown[]; crewArrived?: Receipt[] };
  expect(Array.isArray(body.crew)).toBe(true);
  return body.crewArrived ?? [];
}

async function ingest(receipt: Receipt, anonymousId = "$posthog_cookieless"): Promise<string | null> {
  const response = await EVENTS(new Request("http://localhost/api/events", {
    method: "POST",
    headers: { "content-type": "application/json", "x-real-ip": "198.51.100.80", "user-agent": "Mozilla/5.0" },
    body: JSON.stringify({
      name: "crew_arrived",
      props: { guestsArrived: receipt.guestsArrived },
      anonymousId,
      analyticsConsent: true,
      deliveryToken: receipt.deliveryToken,
    }),
  }));
  return response.headers.get("x-analytics-delivery");
}

describe("the host-loop events are registered with no identifying props", () => {
  it("drops a crew id, a handle or a capacity from the step events", () => {
    for (const name of ["open_crawl_opened", "crew_join_requested", "crew_join_accepted"] as const) {
      expect(sanitizeEvent(name, { crewId: "crew-1", handle: "night_owl", capacity: 8 }))
        .toEqual({ name, props: {} });
    }
  });
});

describe("crew_arrived receipts on a status write", () => {
  it("recovers failed delivery through another member's later byte-identical receipts", async () => {
    const { planId, hostToken, guestTokens } = await hostedPlan(4);
    for (const token of guestTokens) await setStatus(planId, token, "here");
    const fromGuest = await setStatus(planId, guestTokens[0]!, "here");
    expect(fromGuest.map((receipt) => receipt.guestsArrived)).toEqual(["1", "2-3", "4+"]);

    vi.stubEnv("POSTHOG_PROJECT_API_KEY", "phc_test_project");
    const forward = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 503 }));
    vi.stubGlobal("fetch", forward);
    vi.spyOn(console, "log").mockImplementation(() => {});
    for (const receipt of fromGuest) expect(await ingest(receipt)).toBe("retry");
    expect(forward).toHaveBeenCalledTimes(3);

    vi.setSystemTime(new Date("2026-11-12T18:10:00.000Z"));
    const fromHost = await setStatus(planId, hostToken, "here");
    forward.mockResolvedValue(new Response(null, { status: 200 }));
    for (const receipt of fromHost) {
      expect(await ingest(receipt, "$posthog_cookieless")).toBe("delivered");
      expect(await ingest(receipt, "$posthog_cookieless")).toBe("delivered");
    }
    expect(fromHost).toEqual(fromGuest);
    expect(forward).toHaveBeenCalledTimes(6);
    const forwarded = forward.mock.calls.map(([, init]) => JSON.parse(String((init as RequestInit).body)) as {
      properties: { $insert_id: string };
    });
    expect(forwarded.slice(3).map((body) => body.properties.$insert_id))
      .toEqual(fromGuest.map((receipt) => eventIdOf(receipt.deliveryToken)));
  });
});

describe("each step event fires on the server's first answer only", () => {
  beforeEach(() => tracked.mockClear());

  it("sends each arrival receipt with its delivery token, and drops a malformed one", () => {
    trackCrewArrivedReceipts([
      { deliveryToken: "token-1", guestsArrived: "1" },
      { deliveryToken: "token-4", guestsArrived: "4+" },
      { deliveryToken: "token-x", guestsArrived: "9" },
    ]);
    trackCrewArrivedReceipts(undefined);
    expect(tracked.mock.calls).toEqual([
      ["crew_arrived", { guestsArrived: "1" }, { deliveryToken: "token-1" }],
      ["crew_arrived", { guestsArrived: "4+" }, { deliveryToken: "token-4" }],
    ]);
  });
});
