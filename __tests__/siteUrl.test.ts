
import { afterEach, describe, expect, it, vi } from "vitest";

import { siteOrigin } from "@/lib/siteUrl";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("deployed site URL configuration", () => {
  it("falls back to the apex with a loud server diagnostic at runtime", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://preview-team.vercel.app");
    const diagnostic = vi.spyOn(console, "error").mockImplementation(() => {});

    expect(siteOrigin("https://preview-team.vercel.app/api/auth")).toBe(
      "https://pubmaxxing.com",
    );
    expect(diagnostic).toHaveBeenCalledWith(
      expect.stringMatching(
        /^FATAL: NEXT_PUBLIC_SITE_URL must be the canonical https:\/\/pubmaxxing\.com origin\./,
      ),
    );
  });
});
