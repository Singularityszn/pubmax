import { describe, expect, it } from "vitest";
import { runPostDeploySmoke } from "../scripts/ci/post-deploy-smoke.mjs";

function server(overrides: Record<string, () => Response> = {}) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchImpl: typeof fetch = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    const { hostname, pathname: path, search } = new URL(String(url));
    if (hostname !== "pubmaxxing.com") {
      if (overrides[hostname]) return overrides[hostname]();
      const target = new URL(path + search, "https://pubmaxxing.com");
      if (hostname === "www.pubmaxxing.co.uk") target.searchParams.set("pm_entry", "uk");
      return Response.redirect(target, 308);
    }
    if (overrides[path]) return overrides[path]();
    if (path === "/api/version") return Response.json({ ok: true, deploymentId: "dpl_smoke" });
    if (path === "/api/health") return Response.json({ ok: true, database: "ok" });
    if (path.endsWith(".json")) return Response.json({ rows: [{ id: "pub", name: "A listed pub" }] });
    return new Response("<!doctype html><html><body><main>PubMaxxing</main></body></html>", { headers: { "content-type": "text/html" } });
  };
  return { calls, fetchImpl };
}

describe("read-only post-deploy smoke", () => {
  it("checks public pages and API contracts using only credential-free GETs", async () => {
    const { calls, fetchImpl } = server();
    const result = await runPostDeploySmoke({ fetchImpl, deploymentId: "dpl_smoke" });
    expect(result.ok).toBe(true);
    expect(calls.filter(call => new URL(call.url).hostname === "pubmaxxing.com").map(call => new URL(call.url).pathname)).toEqual([
      "/api/version", "/api/health", "/map", "/plan", "/social", "/messages", "/activity", "/data/venues_slim.json", "/api/version",
    ]);
    for (const host of ["pubmaxxing.co.uk", "www.pubmaxxing.co.uk", "www.pubmaxxing.com"]) {
      expect(calls.some(call => call.url === "https://" + host + "/")).toBe(true);
      expect(calls.some(call => call.url.startsWith("https://" + host + "/map?sel="))).toBe(true);
    }
    for (const { init } of calls) {
      expect(init.method).toBe("GET");
      expect(init.redirect).toBe("manual");
      expect(init.credentials).toBe("omit");
      expect(init.body).toBeUndefined();
      expect(new Headers(init.headers).has("authorization")).toBe(false);
      expect(new Headers(init.headers).has("cookie")).toBe(false);
    }
  });

  it.each([
    ["/api/health", () => Response.json({ ok: true, database: "unavailable" })],
    ["/map", () => new Response("Error", { status: 500 })],
    ["/social", () => Response.redirect("https://example.test", 307)],
    ["/plan", () => Response.json({ ok: true })],
    ["/data/venues_slim.json", () => Response.json({ rows: [] })],
    ["/messages", () => { throw new Error("secret network error"); }],
  ])("fails on a broken %s without exposing response content", async (path, answer) => {
    const result = await runPostDeploySmoke({ ...server({ [path]: answer }) });
    expect(result.ok).toBe(false);
    expect(result.checks.find(check => check.path === path)?.ok).toBe(false);
    expect(JSON.stringify(result)).not.toContain("secret network error");
  });

  it.each([
    [200, "https://pubmaxxing.com/"],
    [307, "https://pubmaxxing.com/"],
    [308, "https://pubmaxxing.com/"],
    [308, "https://example.test/?secret=private"],
  ] as const)("refuses a mirror, temporary redirect or lost shared link (%i, %s)", async (status, location) => {
    const { fetchImpl, calls } = server({
      "pubmaxxing.co.uk": () => new Response(null, { status, headers: { location } }),
    });
    const result = await runPostDeploySmoke({ fetchImpl });
    expect(result.ok).toBe(false);
    expect(JSON.stringify(result)).not.toContain("private");
    expect(calls.some(call => call.url.includes("example.test"))).toBe(false);
  });

  it("refuses a replaced deployment before checking its pages", async () => {
    const { calls, fetchImpl } = server();
    const result = await runPostDeploySmoke({ fetchImpl, deploymentId: "dpl_expected" });
    expect(result.ok).toBe(false);
    expect(calls).toHaveLength(1);
  });

  it("fails when production moves during the smoke", async () => {
    let versions = 0;
    const result = await runPostDeploySmoke(server({
      "/api/version": () => Response.json({ ok: true, deploymentId: ++versions === 1 ? "dpl_smoke" : "dpl_replaced" }),
    }));
    expect(result.ok).toBe(false);
    expect(result.checks.at(-1)).toMatchObject({ path: "/api/version", ok: false });
  });
});
