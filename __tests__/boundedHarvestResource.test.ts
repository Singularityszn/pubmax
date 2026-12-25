import { describe, expect, it, vi } from "vitest";

import {
  fetchBoundedHarvestResource,
} from "@/scripts/lib/boundedHarvestResource.mjs";

const URL = "https://menus.example/menu.pdf";
const allowed = () => true;

describe("bounded harvested resources", () => {
  it("requires a caller-supplied source policy before any request", async () => {
    const fetchImpl = vi.fn();
    await expect(
      fetchBoundedHarvestResource({ url: URL, fetchImpl, isAllowedUrl: () => false, expectedContentTypes: ["application/pdf"], maxBytes: 100 }),
    ).rejects.toMatchObject({ code: "policy-refused" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("rejects cross-origin redirects before requesting the destination", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      new Response(null, { status: 302, headers: { location: "https://evil.example/menu.pdf" } }),
    );
    await expect(
      fetchBoundedHarvestResource({
        url: URL,
        fetchImpl,
        isAllowedUrl: allowed,
        expectedContentTypes: ["application/pdf"],
        maxBytes: 100,
      }),
    ).rejects.toMatchObject({ code: "redirect-refused" });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("refuses robots denial before the resource request", async () => {
    const fetchImpl = vi.fn();
    await expect(
      fetchBoundedHarvestResource({
        url: URL,
        fetchImpl,
        isAllowedUrl: allowed,
        robotsChecker: async () => ({ allowed: false, reason: "robots-disallowed" as const, evidence: "Disallow: /" }),
        expectedContentTypes: ["application/pdf"],
        maxBytes: 100,
      }),
    ).rejects.toMatchObject({ code: "robots-refused" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("does not expose an override for robots refusal", async () => {
    const fetchImpl = vi.fn();
    const input = {
      url: URL,
      fetchImpl,
      isAllowedUrl: () => true,
      robotsChecker: async () => ({ allowed: false, reason: "robots-disallowed" as const, evidence: "Disallow: /" }),
      allowRobotsDenial: true,
      expectedContentTypes: ["application/pdf"],
      maxBytes: 1024,
    } as Parameters<typeof fetchBoundedHarvestResource>[0];
    await expect(
      fetchBoundedHarvestResource(input),
    ).rejects.toMatchObject({ code: "robots-refused" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
