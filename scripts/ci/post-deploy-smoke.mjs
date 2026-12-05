import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { PRODUCTION_SITE_ORIGIN } from "../../lib/siteUrlConfig.mjs";

const PAGES = ["/map", "/plan", "/social", "/messages", "/activity"];
const VERSION = "/api/version";
const DEPLOYMENT_ID = /^[A-Za-z0-9_-]{1,64}$/;

export async function runPostDeploySmoke({ fetchImpl = globalThis.fetch, deploymentId } = {}) {
  const checks = [];
  let boundDeployment = deploymentId;
  async function check(path, judge) {
    const started = performance.now();
    let status = null;
    let problem = "request failed";
    try {
      const response = await fetchImpl(new URL(path, PRODUCTION_SITE_ORIGIN), {
        method: "GET",
        credentials: "omit",
        redirect: "manual",
        headers: { "cache-control": "no-cache", "user-agent": "pubmaxx-post-deploy-smoke" },
        signal: AbortSignal.timeout(15_000),
      });
      status = response.status;
      if (status === 200) problem = await judge(response);
      else {
        problem = "unexpected HTTP status";
        await response.body?.cancel();
      }
    } catch {
      // The report contains no response content or exception text.
    }
    const result = { path, status, ok: problem === null, ms: Math.round(performance.now() - started), ...(problem ? { problem } : {}) };
    checks.push(result);
    return result.ok;
  }
  const version = () => check(VERSION, async response => {
    const body = await response.json();
    if (body?.ok !== true || typeof body.deploymentId !== "string" || !DEPLOYMENT_ID.test(body.deploymentId)) return "invalid version response";
    boundDeployment ??= body.deploymentId;
    return body.deploymentId === boundDeployment ? null : "production deployment changed";
  });
  if (!await version()) return { ok: false, checks };
  await check("/api/health", async response => {
    const body = await response.json();
    return body?.ok === true && body.database === "ok" ? null : "database health failed";
  });
  for (const path of PAGES) {
    await check(path, async response => {
      const html = await response.text();
      return response.headers.get("content-type")?.includes("text/html") && /<main[\s>]/i.test(html)
        ? null : "page did not render HTML with main content";
    });
  }
  await check("/data/venues_slim.json", async response => {
    const body = await response.json();
    return Array.isArray(body?.rows) && body.rows.length > 0 && body.rows.every(row => typeof row.id === "string" && typeof row.name === "string")
      ? null : "venue data is empty or invalid";
  });
  await version();
  return { ok: checks.every(check => check.ok), checks };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const result = await runPostDeploySmoke({ deploymentId: process.env.EXPECTED_DEPLOYMENT_ID || undefined });
  console.log(JSON.stringify(result, null, 2));
  process.exitCode = result.ok ? 0 : 1;
}
