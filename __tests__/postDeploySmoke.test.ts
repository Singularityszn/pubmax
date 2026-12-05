import { describe, expect, it } from "vitest";
import { runPostDeploySmoke } from "../scripts/ci/post-deploy-smoke.mjs";

function server(overrides: Record<string, () => Response> = {}) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchImpl: typeof fetch = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    const path = new URL(String(url)).pathname;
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
    expect(calls.map(call => new URL(call.url).pathname)).toEqual([
      "/api/version", "/api/health", "/map", "/plan", "/social", "/messages", "/activity", "/data/venues_slim.json", "/api/version",
    ]);
    for (const { url, init } of calls) {
      expect(new URL(url).origin).toBe("https://pubmaxxing.com");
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
