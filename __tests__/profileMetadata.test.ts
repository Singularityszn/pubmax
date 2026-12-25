import { beforeEach, describe, expect, it, vi } from "vitest";

// Route modules can run assertServerEnv() at import scope (the house pattern).
// On Vercel vitest reads as production without test-scoped Supabase vars, so the
// import would throw — mock it to a no-op, exactly like every sibling route test
// (see __tests__/opsFreeze.test.ts).
vi.mock("@/lib/serverEnv", () => ({ assertServerEnv: () => {} }));

const resolveHandle = vi.hoisted(() => vi.fn());
vi.mock("@/lib/identityHandleStore", () => ({
  identityHandleStore: () => ({ resolve: resolveHandle }),
}));

import { generateMetadata } from "@/app/u/[handle]/page";

describe("profile route metadata", () => {
  beforeEach(() => {
    resolveHandle.mockReset();
    resolveHandle.mockResolvedValue(null);
  });

  it("does not expose a tombstoned profile's current handle through a retired alias", async () => {
    resolveHandle.mockResolvedValue({
      profileId: "profile-1",
      requestedHandle: "old_departed_sam",
      currentHandle: "private_departed_sam",
      redirect: true,
      status: "gone",
    });

    const metadata = await generateMetadata({
      params: Promise.resolve({ handle: "old_departed_sam" }),
    });

    expect(metadata.title).toBe("@old_departed_sam");
    expect(metadata.description).toBe(
      "This account has left. The handle is still reserved, but there is no live profile here any more.",
    );
    expect(JSON.stringify(metadata)).not.toContain("private_departed_sam");
    expect(metadata.robots).toEqual({ index: false, follow: false });
    expect(metadata.alternates).toBeUndefined();
    expect(metadata.openGraph).not.toHaveProperty("url");
  });
});
