import { NextRequest, type NextFetchEvent } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { beenCardSharePath, mintBeenCardShare } from "@/lib/beenCardShare.server";
import { boroughBingoSharePath, mintBoroughBingoShare } from "@/lib/boroughBingoShare.server";
import { mintTopTenShare, topTenSharePath } from "@/lib/passportTopTenShare.server";
import { servesMissingShareCard, type ShareCardPresenceDeps } from "@/lib/shareCardPresence.server";
import { proxy } from "@/proxy";

const KINDS = ["been", "boroughs", "top-ten"] as const;

function deps(card: unknown): ShareCardPresenceDeps {
  const stands = vi.fn(async () => card);
  return { been: stands, boroughs: stands, "top-ten": stands };
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("a share card the proxy checks", () => {
  it.each(KINDS)("a %s card that does not stand is missing", async (kind) => {
    const missing = deps(null);
    expect(await servesMissingShareCard(`/u/fake/${kind}/fake`, () => missing)).toBe(true);
    expect(missing[kind]).toHaveBeenCalledWith("fake", "fake");
  });

  it.each(KINDS)("a %s card that stands is served", async (kind) => {
    expect(await servesMissingShareCard(`/u/fake/${kind}/fake`, () => deps({ handle: "fake" }))).toBe(false);
  });

  it("decodes the handle and the token as the page does", async () => {
    const stands = deps(null);
    await servesMissingShareCard("/u/fake/been/a%2Eb", () => stands);
    expect(stands.been).toHaveBeenCalledWith("fake", "a.b");
  });

  it.each(["/u/fake", "/u/fake/been", "/u/fake/been/fake/x", "/u/fake/lists/fake", "/map"])(
    "%s is no share card and reads nothing",
    async (path) => {
      const untouched = deps(null);
      expect(await servesMissingShareCard(path, () => untouched)).toBe(false);
      expect(untouched.been).not.toHaveBeenCalled();
    },
  );
});

describe("a share card the proxy checks without a durable store", () => {
  it.each([
    ["been", () => beenCardSharePath("fake", mintBeenCardShare("fake", 12, null))],
    ["boroughs", () => boroughBingoSharePath("fake", mintBoroughBingoShare("fake", 11))],
    ["top-ten", () => topTenSharePath("fake", mintTopTenShare("fake", ["a"]))],
  ])("serves a %s card signed with the configured key", async (_kind, path) => {
    expect(await servesMissingShareCard(path())).toBe(false);
  });

  it.each(KINDS)("leaves a %s card to the page when the key is the process's own", async (kind) => {
    vi.stubEnv("PLAN_IDEMPOTENCY_SECRET", "");
    vi.stubEnv("RATE_LIMIT_SALT", "");
    expect(await servesMissingShareCard(`/u/fake/${kind}/fake`)).toBe(false);
  });
});

describe("the proxy on a missing share card", () => {
  it.each(KINDS)("rewrites a forged %s link to a path no route serves", async (kind) => {
    const response = await proxy(
      new NextRequest(`https://pubmaxxing.com/u/fake/${kind}/fake`, { headers: { host: "pubmaxxing.com" } }),
      {} as NextFetchEvent,
    );
    const rewritten = response?.headers.get("x-middleware-rewrite");
    const target = rewritten ? new URL(rewritten, "https://pubmaxxing.com").pathname : null;
    expect(target).toMatch(/^\/_/);
    expect(target).not.toBe("/_not-found");
    expect(response?.headers.get("Content-Security-Policy")).toBeTruthy();
  });
});
