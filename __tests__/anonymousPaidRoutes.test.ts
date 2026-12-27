// No API route may spend a paid provider for a caller with no session unless
// the deployment ceiling stands in front of it (thermonuclear review P1-3).
//
// Every route under app/api is imported, and a route whose import loads a paid
// client must carry a probe below: a real request, sent with no session, that
// has to get its expected answer without any paid call. Most answers are a
// refusal; a route open to anonymous callers by design, such as an image
// report on a seeded profile, answers for real, and so does a route whose
// closed ceiling withholds only the model (Ask and The Landlord answer from
// their deterministic or grounded path) or that calls no paid model at all
// (plan generation). Every paid client reaches its
// provider through the global fetch, so that fetch records the calls: a call to
// a provider domain is a paid call, however its host is spelled in the source.
// Every provider key is set, every paid-spend ceiling is closed and every
// operator secret is configured as a deployment configures it, so a route that
// would spend for an anonymous caller does here.

import { readdirSync, statSync } from "node:fs";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  PAID_SPEND_LANES,
  paidSpendBudgetEnvName,
} from "@/lib/paidSpendBudget";
import { __resetPintDrops } from "@/lib/pintDrops";

const ROOT = process.cwd();
const API_DIR = path.join(ROOT, "app", "api");

const PAID_PROVIDER_DOMAINS = [
  "openrouter.ai",
  "anthropic.com",
  "openai.com",
  "elevenlabs.io",
  "typesafe.ai",
  "tavily.com",
  "firecrawl.dev",
  "exa.ai",
  "context.dev",
  "places.googleapis.com",
  "nebius.ai",
  "nebius.com",
];

const PAID_PROVIDER_KEYS = [
  "OPENROUTER_API_KEY",
  "ANTHROPIC_API_KEY",
  "OPENAI_API_KEY",
  "ELEVENLABS_API_KEY",
  "TYPESAFE_API_KEY",
  "TAVILY_API_KEY",
  "FIRECRAWL_API_KEY",
  "EXA_API_KEY",
  "CONTEXT_DEV_API_KEY",
];

function routeFiles(dir: string, acc: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) routeFiles(full, acc);
    else if (entry === "route.ts" || entry === "route.tsx") acc.push(path.relative(ROOT, full));
  }
  return acc.sort();
}

const API_ROUTES = routeFiles(API_DIR);

type PaidRouteCase = {
  route: string;
  call: () => Promise<Response>;
  answer: { status: number; body: Record<string, unknown> };
};

function jsonPost(url: string, body: unknown): Request {
  return new Request(url, {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.7" },
    body: JSON.stringify(body),
  });
}

function anonymousGet(url: string): Request {
  return new Request(url, { headers: { "x-forwarded-for": "203.0.113.7" } });
}

function photoPost(url: string): Request {
  const form = new FormData();
  form.set("photo", new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "pint.png", { type: "image/png" }));
  return new Request(url, {
    method: "POST",
    headers: { "x-forwarded-for": "203.0.113.7" },
    body: form,
  });
}

const params = <T,>(value: T) => ({ params: Promise.resolve(value) });

const UNAUTHENTICATED = { status: 401, body: { code: "UNAUTHENTICATED" } };
const SIGN_IN_TO_CONTRIBUTE = { status: 401, body: { status: "sign_in_required" } };
const SIGN_IN_AS_OWNER = { status: 403, body: { code: "FORBIDDEN" } };
const CRON_UNAUTHORIZED = { status: 401, body: { code: "CRON_UNAUTHORIZED" } };
const REPORT_ACCEPTED = { status: 200, body: { ok: true } };
const ANSWERED_WITHOUT_MODEL = { status: 200, body: { answer: expect.any(String) } };
const PLANNED = { status: 200, body: { grounded: true } };

const REPORTED_HANDLE = "reported";
const REPORTED_GALLERY_COVER_ID = "77777777-7777-4777-8777-777777777771";

/** A profile with an approved avatar, cover and gallery cover, so a report reaches a real image. */
async function seedReportedProfile(): Promise<void> {
  const { __resetMemoryProfiles, profileStore } = await import("@/lib/profileStore");
  const { __resetProfileCoverPhotos, memoryProfileCoverPhotoStore } = await import(
    "@/lib/profileCoverPhotoStore"
  );
  const { profileImageServingKey } = await import("@/lib/profileImageSlots");
  __resetMemoryProfiles();
  __resetProfileCoverPhotos();
  const store = profileStore();
  const profile = await store.createOwned(REPORTED_HANDLE, "user-reported");
  const images = [
    ["avatar", "11111111-1111-4111-8111-111111111111"],
    ["cover", "22222222-2222-4222-8222-222222222222"],
  ] as const;
  for (const [slot, generation] of images) {
    await store.setOwnedImage(REPORTED_HANDLE, slot, {
      objectKey: profileImageServingKey(slot, profile.id, generation),
      generation,
      moderationState: "approved",
    });
  }
  const galleryGeneration = "55555555-5555-4555-8555-555555555555";
  await memoryProfileCoverPhotoStore.create({
    id: REPORTED_GALLERY_COVER_ID,
    profileId: profile.id,
    generation: galleryGeneration,
    objectKey: profileImageServingKey("cover", profile.id, galleryGeneration),
  });
}

const cronProbe = (job: string): PaidRouteCase => ({
  route: `app/api/cron/${job}/route.ts`,
  call: async () =>
    (await import(/* @vite-ignore */ path.join(ROOT, "app/api/cron", job, "route.ts"))).GET(
      anonymousGet(`http://localhost/api/cron/${job}`),
    ),
  answer: CRON_UNAUTHORIZED,
});

/** Every route handler that can reach a paid provider, called with no session. */
const PAID_ROUTES: PaidRouteCase[] = [
  {
    route: "app/api/board-reads/route.ts",
    call: async () => {
      const form = new FormData();
      form.set("venueId", "venue-eltcmh");
      form.set("photo", new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], "board.jpg", { type: "image/jpeg" }));
      return (await import("@/app/api/board-reads/route")).POST(
        new Request("http://localhost/api/board-reads", {
          method: "POST",
          headers: { "x-forwarded-for": "203.0.113.7" },
          body: form,
        }),
      );
    },
    answer: SIGN_IN_TO_CONTRIBUTE,
  },
  {
    route: "app/api/business/costs/read/route.ts",
    call: async () => {
      const form = new FormData();
      form.set("venueId", "venue-eltcmh");
      form.set("photo", new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], "invoice.jpg", { type: "image/jpeg" }));
      return (await import("@/app/api/business/costs/read/route")).POST(
        new Request("http://localhost/api/business/costs/read", { method: "POST", body: form }),
      );
    },
    answer: UNAUTHENTICATED,
  },
  // The two price doors read a bill in the background (captain 5 Nov 2026).
  // A priced write with a bill and no session is refused before anything is
  // stored, so no bill is ever handed to the vision lane.
  {
    route: "app/api/pint-drops/route.ts",
    call: async () => {
      const form = new FormData();
      form.set("venueId", "venue-eltcmh");
      form.set("handle", "anon_drinker");
      form.set("priceGbp", "4.50");
      form.set("receipt_photo", new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], "bill.jpg", { type: "image/jpeg" }));
      return (await import("@/app/api/pint-drops/route")).POST(
        new Request("http://localhost/api/pint-drops", {
          method: "POST",
          headers: { "x-forwarded-for": "203.0.113.7" },
          body: form,
        }),
      );
    },
    answer: UNAUTHENTICATED,
  },
  {
    route: "app/api/price-submit/route.ts",
    call: async () => {
      const form = new FormData();
      form.set("venueId", "venue-eltcmh");
      form.set("drinkCategory", "beer");
      form.set("priceGbp", "4.50");
      form.set("receipt_photo", new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], "bill.jpg", { type: "image/jpeg" }));
      return (await import("@/app/api/price-submit/route")).POST(
        new Request("http://localhost/api/price-submit", {
          method: "POST",
          headers: { "x-forwarded-for": "203.0.113.7" },
          body: form,
        }),
      );
    },
    answer: SIGN_IN_TO_CONTRIBUTE,
  },
  {
    route: "app/api/rounds/[code]/route.ts",
    call: async () => {
      await seedReportedProfile();
      const form = new FormData();
      form.set("payload", JSON.stringify({
        action: "recordSpend",
        handle: REPORTED_HANDLE,
        payerHandle: REPORTED_HANDLE,
        venueId: "venue-eltcmh",
        clientRef: "anonymous-billed-round",
        items: [{ drinkName: "Guinness pint", drinkCategory: "beer", priceGbp: 4.5, source: "round" }],
      }));
      form.set("receipt_photo", new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], "bill.jpg", { type: "image/jpeg" }));
      return (await import("@/app/api/rounds/[code]/route")).POST(
        new Request("http://localhost/api/rounds/BCDFGH", {
          method: "POST",
          headers: { "x-forwarded-for": "203.0.113.7" },
          body: form,
        }),
        params({ code: "BCDFGH" }),
      );
    },
    answer: SIGN_IN_AS_OWNER,
  },
  {
    route: "app/api/pub-list-import/route.ts",
    call: async () =>
      (await import("@/app/api/pub-list-import/route")).POST(
        jsonPost("http://localhost/api/pub-list-import", { text: "Try The Harp and The Blue Bell." }),
      ),
    answer: { status: 200, body: { importId: expect.any(String), items: expect.any(Array) } },
  },
  {
    route: "app/api/mcp/route.ts",
    call: async () => {
      const request = jsonPost("http://localhost/api/mcp", {
        jsonrpc: "2.0", id: 1, method: "tools/call", params: {
          name: "pubmaxx_plan_evening", arguments: { request: "A quiet crawl in Soho" },
        },
      });
      request.headers.set("accept", "application/json, text/event-stream");
      request.headers.set("host", "localhost");
      const { POST } = await import("@/app/api/mcp/route");
      // The route ends a request after 25 s of real time. This probe is about paid calls, so its
      // deadline never fires: a busy machine cannot turn the plan into a 503.
      const deadline = vi.spyOn(AbortSignal, "timeout").mockImplementation(() => new AbortController().signal);
      try {
        return await POST(request);
      } finally {
        deadline.mockRestore();
      }
    },
    answer: { status: 200, body: { result: { structuredContent: { venueIds: expect.any(Array) } } } },
  },
  {
    route: "app/api/ask/route.ts",
    call: async () =>
      (await import("@/app/api/ask/route")).POST(
        jsonPost("http://localhost/api/ask", { query: "Where is a quiet pint" }),
      ),
    answer: ANSWERED_WITHOUT_MODEL,
  },
  {
    route: "app/api/heritage/route.ts",
    call: async () =>
      (await import("@/app/api/heritage/route")).POST(
        jsonPost("http://localhost/api/heritage", {
          venueName: "The Lamb",
          question: "How old is this pub?",
        }),
      ),
    answer: ANSWERED_WITHOUT_MODEL,
  },
  {
    route: "app/api/plans/generate/route.ts",
    call: async () =>
      (await import("@/app/api/plans/generate/route")).POST(
        jsonPost("http://localhost/api/plans/generate", { query: "A quiet crawl in Soho" }),
      ),
    answer: PLANNED,
  },
  {
    route: "app/api/pub-pal/chat/route.ts",
    call: async () =>
      (await import("@/app/api/pub-pal/chat/route")).POST(
        jsonPost("http://localhost/api/pub-pal/chat", { query: "Where is a quiet pint" }),
      ),
    answer: UNAUTHENTICATED,
  },
  {
    route: "app/api/pub-pal/tools/[toolName]/route.ts",
    call: async () =>
      (await import("@/app/api/pub-pal/tools/[toolName]/route")).POST(
        jsonPost("http://localhost/api/pub-pal/tools/venue_heritage", {
          args: { venueName: "The Lamb" },
        }),
        params({ toolName: "venue_heritage" }),
      ),
    answer: UNAUTHENTICATED,
  },
  {
    route: "app/api/pub-pal/tool-turn/route.ts",
    call: async () =>
      (await import("@/app/api/pub-pal/tool-turn/route")).POST(
        jsonPost("http://localhost/api/pub-pal/tool-turn", {
          conversationId: "conversation-1",
          query: "Where is a quiet pint",
        }),
      ),
    answer: UNAUTHENTICATED,
  },
  {
    route: "app/api/pub-pal/voice-token/route.ts",
    call: async () =>
      (await import("@/app/api/pub-pal/voice-token/route")).POST(
        jsonPost("http://localhost/api/pub-pal/voice-token", {}),
      ),
    answer: UNAUTHENTICATED,
  },
  {
    route: "app/api/drink-wall/route.ts",
    call: async () =>
      (await import("@/app/api/drink-wall/route")).POST(photoPost("http://localhost/api/drink-wall")),
    answer: SIGN_IN_TO_CONTRIBUTE,
  },
  {
    route: "app/api/venue-photos/route.ts",
    call: async () =>
      (await import("@/app/api/venue-photos/route")).POST(photoPost("http://localhost/api/venue-photos")),
    answer: SIGN_IN_TO_CONTRIBUTE,
  },
  {
    route: "app/api/profiles/[handle]/avatar/route.ts",
    call: async () =>
      (await import("@/app/api/profiles/[handle]/avatar/route")).POST(
        photoPost("http://localhost/api/profiles/someone/avatar"),
        params({ handle: "someone" }),
      ),
    answer: SIGN_IN_AS_OWNER,
  },
  {
    route: "app/api/profiles/[handle]/cover/route.ts",
    call: async () =>
      (await import("@/app/api/profiles/[handle]/cover/route")).POST(
        photoPost("http://localhost/api/profiles/someone/cover"),
        params({ handle: "someone" }),
      ),
    answer: SIGN_IN_AS_OWNER,
  },
  {
    route: "app/api/profiles/[handle]/covers/route.ts",
    call: async () =>
      (await import("@/app/api/profiles/[handle]/covers/route")).POST(
        photoPost("http://localhost/api/profiles/someone/covers"),
        params({ handle: "someone" }),
      ),
    answer: SIGN_IN_AS_OWNER,
  },
  {
    route: "app/api/messages/[id]/route.ts",
    call: async () =>
      (await import("@/app/api/messages/[id]/route")).POST(
        jsonPost("http://localhost/api/messages/thread-1", {
          action: "send",
          handle: "someone",
          body: "A pint?",
        }),
        params({ id: "thread-1" }),
      ),
    answer: UNAUTHENTICATED,
  },
  {
    route: "app/api/profiles/[handle]/avatar/report/route.ts",
    call: async () => {
      await seedReportedProfile();
      return (await import("@/app/api/profiles/[handle]/avatar/report/route")).POST(
        jsonPost(`http://localhost/api/profiles/${REPORTED_HANDLE}/avatar/report`, { reason: "spam" }),
        params({ handle: REPORTED_HANDLE }),
      );
    },
    answer: REPORT_ACCEPTED,
  },
  {
    route: "app/api/profiles/[handle]/cover/report/route.ts",
    call: async () => {
      await seedReportedProfile();
      return (await import("@/app/api/profiles/[handle]/cover/report/route")).POST(
        jsonPost(`http://localhost/api/profiles/${REPORTED_HANDLE}/cover/report`, { reason: "spam" }),
        params({ handle: REPORTED_HANDLE }),
      );
    },
    answer: REPORT_ACCEPTED,
  },
  {
    route: "app/api/profiles/[handle]/covers/[coverId]/report/route.ts",
    call: async () => {
      await seedReportedProfile();
      return (await import("@/app/api/profiles/[handle]/covers/[coverId]/report/route")).POST(
        jsonPost(
          `http://localhost/api/profiles/${REPORTED_HANDLE}/covers/${REPORTED_GALLERY_COVER_ID}/report`,
          { reason: "spam" },
        ),
        params({ handle: REPORTED_HANDLE, coverId: REPORTED_GALLERY_COVER_ID }),
      );
    },
    answer: REPORT_ACCEPTED,
  },
  {
    route: "app/api/profiles/[handle]/covers/[coverId]/route.ts",
    call: async () =>
      (await import("@/app/api/profiles/[handle]/covers/[coverId]/route")).DELETE(
        new Request("http://localhost/api/profiles/someone/covers/cover-1", {
          method: "DELETE",
          headers: { "x-forwarded-for": "203.0.113.7" },
        }),
        params({ handle: "someone", coverId: "cover-1" }),
      ),
    answer: SIGN_IN_AS_OWNER,
  },
  {
    route: "app/api/social/stories/route.ts",
    call: async () => (await import("@/app/api/social/stories/route")).POST(photoPost("http://localhost/api/social/stories")),
    answer: { status: 401, body: { code: "SOCIAL_SIGN_IN_REQUIRED" } },
  },
  {
    route: "app/api/admin/social-videos/route.ts",
    call: async () => (await import("@/app/api/admin/social-videos/route")).GET(
      anonymousGet("http://localhost/api/admin/social-videos"),
    ),
    answer: SIGN_IN_AS_OWNER,
  },
  {
    route: "app/api/messages/route.ts",
    call: async () => (await import("@/app/api/messages/route")).POST(
      jsonPost("http://localhost/api/messages", { action: "send", handle: "someone", body: "A pint?" }),
    ),
    answer: UNAUTHENTICATED,
  },
  {
    route: "app/api/social/posts/route.ts",
    call: async () => (await import("@/app/api/social/posts/route")).POST(photoPost("http://localhost/api/social/posts")),
    answer: { status: 401, body: { code: "SOCIAL_SIGN_IN_REQUIRED" } },
  },
  {
    route: "app/api/social/posts/[postId]/route.ts",
    call: async () => (await import("@/app/api/social/posts/[postId]/route")).PATCH(
      new Request("http://localhost/api/social/posts/post-id", { method: "PATCH" }),
      params({ postId: "post-id" }),
    ),
    answer: { status: 401, body: { code: "SOCIAL_SIGN_IN_REQUIRED" } },
  },
  {
    route: "app/api/social/posts/[postId]/photos/route.ts",
    call: async () => (await import("@/app/api/social/posts/[postId]/photos/route")).POST(
      photoPost("http://localhost/api/social/posts/post-id/photos"),
      params({ postId: "post-id" }),
    ),
    answer: { status: 401, body: { code: "SOCIAL_SIGN_IN_REQUIRED" } },
  },
  cronProbe("purge-social-media"),
];

/**
 * Anonymous paid routes that still skip the deployment ceiling, each with the
 * task that owns closing it. This list may only shrink: an entry that stops
 * spending without a session must be deleted.
 */
const KNOWN_UNGUARDED_ANONYMOUS_PAID_ROUTES: Array<{
  route: string;
  owner: string;
  call: () => Promise<Response>;
}> = [];

function isPaidHost(host: string): boolean {
  return PAID_PROVIDER_DOMAINS.some((domain) => host === domain || host.endsWith(`.${domain}`));
}

function paidHostsCalled(fetchMock: ReturnType<typeof vi.fn>): string[] {
  return fetchMock.mock.calls
    .map(([input]) => new URL(input instanceof Request ? input.url : String(input)).hostname)
    .filter(isPaidHost);
}

/** Every module that calls a paid provider, named for the provider it calls. */
const PAID_CLIENTS: Record<string, string> = {
  "@typesafe-ai/sdk": "TypeSafe",
  "@/lib/ask/modelLoop": "Anthropic (ask)",
  "@/lib/claudeJson.server": "Anthropic (JSON lane)",
  "@/lib/pubListImport.server": "Anthropic (pub list import)",
  "@/lib/boardRead.server": "Anthropic (board read)",
  "@/lib/billCheck.server": "Anthropic (bill check)",
  "@/lib/palElevenLabsChat.server": "ElevenLabs (chat)",
  "@/lib/palClaudeChat.server": "Anthropic (chat)",
  "@/app/api/pub-pal/voice-token/route": "ElevenLabs (voice)",
  "@/lib/contextDev": "context.dev",
  "@/lib/harvest/firecrawl": "Firecrawl",
};

/** The paid clients a fresh import of this route loads. */
async function paidClientsLoadedBy(route: string): Promise<string[]> {
  const loaded = new Set<string>();
  vi.resetModules();
  for (const [specifier, provider] of Object.entries(PAID_CLIENTS)) {
    vi.doMock(specifier, async (load) => {
      loaded.add(provider);
      return load();
    });
  }
  await import(/* @vite-ignore */ path.join(ROOT, route));
  return [...loaded].sort();
}

const PROBED_ROUTES = new Set([
  ...PAID_ROUTES.map(({ route }) => route),
  ...KNOWN_UNGUARDED_ANONYMOUS_PAID_ROUTES.map(({ route }) => route),
]);

describe("an API route called without a session", () => {
  let paidFetch: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    __resetPintDrops();
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    for (const lane of PAID_SPEND_LANES) vi.stubEnv(paidSpendBudgetEnvName(lane), "0");
    for (const key of PAID_PROVIDER_KEYS) vi.stubEnv(key, `test-${key.toLowerCase()}`);
    vi.stubEnv("ELEVENLABS_PUB_PAL_AGENT_ID", "test-agent");
    vi.stubEnv("ELEVENLABS_LLM_SHARED_SECRET", "test-shared-secret");
    vi.stubEnv("CRON_SECRET", "test-cron-secret");
    vi.stubEnv("ADMIN_TOKEN", "test-admin-token");
    paidFetch = vi.fn(async () => new Response("{}", { status: 503 }));
    vi.stubGlobal("fetch", paidFetch);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it.each(API_ROUTES)("%s has an anonymous probe if it loads a paid client", async (route) => {
    const paidClients = await paidClientsLoadedBy(route);

    expect(
      paidClients.length === 0 || PROBED_ROUTES.has(route),
      `add a probe body for ${route} (it loads ${paidClients.join(", ")})`,
    ).toBe(true);
  }, 120_000);

  it.each(PAID_ROUTES)("$route answers a real request with no session and no paid call", async ({ route, call, answer }) => {
    expect(API_ROUTES).toContain(route);

    const response = await call();

    expect(response.status).toBe(answer.status);
    expect(await response.json()).toMatchObject(answer.body);
    expect(paidHostsCalled(paidFetch)).toEqual([]);
  });
});
