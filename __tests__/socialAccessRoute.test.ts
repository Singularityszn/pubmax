import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/serverEnv", () => ({ assertServerEnv: () => {} }));

const state = vi.hoisted(() => ({
  access: { available: true, state: "sign_in_required" } as unknown,
}));

vi.mock("@/lib/socialAccessServer", () => ({
  resolveSocialAccess: async () => state.access,
}));

import { GET } from "@/app/api/social/access/route";

function request(): Request {
  return new Request("http://localhost/api/social/access");
}

describe("/api/social/access", () => {
  it("returns public access state with private no-store caching", async () => {
    const response = await GET(request());

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(await response.json()).toEqual({ state: "sign_in_required" });
  });
});
