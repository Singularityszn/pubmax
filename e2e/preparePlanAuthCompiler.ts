import { request, type FullConfig } from "@playwright/test";

export default async function preparePlanAuthServerPayloads(config: FullConfig): Promise<void> {
  if (process.env.PW_DISPOSABLE_PLAN_DB !== "1" || process.env.PW_DEV_SERVER !== "1"
    || !process.env.PW_DISPOSABLE_MAIL_URL) {
    throw new Error("Plan server-payload preparation requires the disposable email lane.");
  }
  const baseURL = config.projects.find((project) => project.name === "chromium")?.use.baseURL;
  const url = baseURL ? new URL(baseURL) : null;
  if (!url || url.protocol !== "http:" || !["localhost", "127.0.0.1"].includes(url.hostname)
    || url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new Error("Plan server-payload preparation requires the owned loopback server.");
  }
  const client = await request.newContext({
    baseURL: url.origin,
    storageState: { cookies: [], origins: [] },
  });
  try {
    // Next requires the empty _rsc marker when no router-state headers are sent.
    for (const [path, rsc] of [
      ["/api/auth/providers", false],
      ["/api/auth/session", false],
      ["/login", false],
      ["/u/you", false],
      ["/map?_rsc=", true],
      ["/login?_rsc=", true],
    ] as const) {
      const started = performance.now();
      const response = await client.get(path, {
        maxRedirects: 0,
        headers: rsc ? { RSC: "1" } : undefined,
      });
      try {
        if (response.status() !== 200) {
          throw new Error(`Plan server-payload preparation: ${path} returned ${response.status()}.`);
        }
        if (rsc && (response.headers()["content-type"]?.split(";")[0].trim() !== "text/x-component"
          || !(await response.body()).length)) {
          throw new Error(`Plan server-payload preparation: ${path} did not return a nonempty RSC payload.`);
        }
        console.info(`Plan dev payload: GET ${path} 200 (${Math.round(performance.now() - started)}ms)`);
      } finally {
        await response.dispose();
      }
    }
  } finally {
    await client.dispose();
  }
}
