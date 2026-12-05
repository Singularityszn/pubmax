import { describe, expect, it, vi } from "vitest";

import { GET as getPosts } from "@/app/api/social/posts/route";

vi.mock("@/lib/serverEnv", () => ({ assertServerEnv: () => {} }));

vi.mock("@/lib/socialAccessServer", () => ({
  requireVerifiedSocialActor: async (request: Request) => request.headers.has("authorization")
    ? { ok: false, status: 403, code: "SOCIAL_ADULT_VERIFICATION_REQUIRED", error: "Claim a handle to use Social." }
    : { ok: false, status: 401, code: "SOCIAL_SIGN_IN_REQUIRED", error: "Sign in to use Social." },
}));

describe("the former guest Social feed", () => {
  it.each([
    { headers: new Headers(), status: 401 },
    { headers: new Headers({ authorization: "Bearer unclaimed-test-account" }), status: 403 },
  ])("refuses to list London posts with access status $status", async ({ headers, status }) => {
    const response = await getPosts(new Request("http://localhost/api/social/posts?lane=london", { headers }));
    expect(response.status).toBe(status);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(await response.json()).not.toHaveProperty("posts");
  });
});
