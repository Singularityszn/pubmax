import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { generateMetadata } from "@/app/social/page";

describe("/social generateMetadata indexing", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  // Social needs an account with a handle, so no crawler indexes it.
  for (const flag of ["", "1"]) {
    it(`keeps Social out of search with the friends launch flag ${flag ? "on" : "off"}`, async () => {
      vi.stubEnv("PUBMAX_SOCIAL_FRIENDS_LAUNCH", flag);
      const metadata = await generateMetadata({ searchParams: Promise.resolve({}) });
      expect(metadata.robots).toEqual({ index: false, follow: false });
    });
  }
});
