import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GET } from "@/app/api/citymcp/buzz/route";
import { resetCityBuzzCache } from "@/lib/citymcp/buzz";
import { defined } from "@/__tests__/helpers/defined";

const realFetch = global.fetch;
// The route now rate-limits per IP (S2) before anything else. Vercel's vitest
// run sets NODE_ENV=production with real Supabase env vars, which would send
// the limiter down its durable (network) path here; deleting the two env vars
// for the test keeps it on the deterministic in-memory path (same technique
// as __tests__/lastTrainRoute.test.ts).
const ORIGINAL_SUPABASE_URL = process.env.SUPABASE_URL;
const ORIGINAL_SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

function sseFrame(payload: unknown): string {
  return `event: message\ndata: ${JSON.stringify(payload)}\n\n`;
}

function buzzEnvelope(structuredContent: unknown): string {
  return sseFrame({
    jsonrpc: "2.0",
    id: 1,
    result: { structuredContent },
  });
}

beforeEach(() => {
  vi.restoreAllMocks();
  resetCityBuzzCache();
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
});

afterEach(() => {
  global.fetch = realFetch;
  if (ORIGINAL_SUPABASE_URL === undefined) delete process.env.SUPABASE_URL;
  else process.env.SUPABASE_URL = ORIGINAL_SUPABASE_URL;
  if (ORIGINAL_SUPABASE_SERVICE_ROLE_KEY === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  else process.env.SUPABASE_SERVICE_ROLE_KEY = ORIGINAL_SUPABASE_SERVICE_ROLE_KEY;
});

describe("GET /api/citymcp/buzz", () => {
  it("serves the second request for the same id from cache", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        buzzEnvelope({
          buzz: { value: { summary: "Cached summary." } },
        }),
        { status: 200 },
      ),
    );
    global.fetch = fetchMock as unknown as typeof fetch;

    const url = "http://localhost/api/citymcp/buzz?id=ChIJoCache";
    const first = await GET(new Request(url));
    expect((await first.json()).buzz.summary).toBe("Cached summary.");
    const second = await GET(new Request(url));
    expect((await second.json()).buzz.summary).toBe("Cached summary.");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("429s past the shared CityMCP-surface budget (~60/min per hashed IP)", async () => {
    global.fetch = vi.fn(async () => new Response("nope", { status: 503 })) as unknown as typeof fetch;

    const responses: Response[] = [];
    for (let i = 0; i < 61; i++) {
      responses.push(
        await GET(
          new Request("http://localhost/api/citymcp/buzz?id=ChIJoLimit", {
            headers: { "x-forwarded-for": "198.51.100.30" },
          }),
        ),
      );
    }

    expect(responses.slice(0, 60).every((res) => res.status !== 429)).toBe(true);
    expect(defined(responses[60]).status).toBe(429);
    expect(await defined(responses[60]).json()).toEqual({
      error: "Wait a moment, then try again.",
      code: "RATE_LIMITED",
      retryable: true,
      buzz: null,
    });
  });
});
