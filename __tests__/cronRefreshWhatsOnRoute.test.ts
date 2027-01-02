import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/whatsOnRefresh.server", () => ({
  refreshWhatsOnListings: vi.fn(),
}));

import { GET } from "@/app/api/cron/refresh-whats-on/route";
import { refreshWhatsOnListings } from "@/lib/whatsOnRefresh.server";

function req(auth?: string): Request {
  return new Request("https://pubmaxxing.com/api/cron/refresh-whats-on", {
    headers: auth ? { authorization: auth } : {},
  });
}

beforeEach(() => {
  vi.stubEnv("CRON_SECRET", "test-secret");
  vi.mocked(refreshWhatsOnListings).mockResolvedValue({
    ok: true,
    mode: "providers",
    written: 12,
    observedAt: "2026-08-24T05:30:00.000Z",
    providers: [{ name: "ticketmaster", configured: true, rows: 4 }],
    kinds: [
      { name: "quiz", kind: "quiz", rows: 2 },
      { name: "deal", kind: "deal", rows: 3 },
      { name: "music", kind: "music", rows: 2 },
      { name: "sport", kind: "sport", rows: 1 },
    ],
    failed: [],
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("GET /api/cron/refresh-whats-on", () => {
  it("401s without the cron secret", async () => {
    const res = await GET(req("Bearer wrong"));
    expect(res.status).toBe(401);
  });

  it("names a failed source in the answer and the log while the other rows stand", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(refreshWhatsOnListings).mockResolvedValue({
      ok: false, mode: "providers", written: 9, observedAt: null, providers: [], kinds: [],
      failed: ["luma: Luma /discover: page data missing"],
    });
    const body = await (await GET(req("Bearer test-secret"))).json();
    expect(body).toMatchObject({ ok: false, written: 9, failed: ["luma: Luma /discover: page data missing"] });
    expect(error.mock.calls.flat().join(" ")).toContain("luma: Luma /discover: page data missing");
    error.mockRestore();
  });
});
