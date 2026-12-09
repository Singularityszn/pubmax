import { request, type FullConfig } from "@playwright/test";

export default async function preparePlanAuthCompiler(config: FullConfig): Promise<void> {
  if (process.env.PW_DISPOSABLE_PLAN_DB !== "1" || process.env.PW_DEV_SERVER !== "1"
    || !process.env.PW_DISPOSABLE_MAIL_URL) {
    throw new Error("Plan compiler preparation requires the disposable email lane.");
  }
  const baseURL = config.projects.find((project) => project.name === "chromium")?.use.baseURL;
  const url = baseURL ? new URL(baseURL) : null;
  if (!url || url.protocol !== "http:" || !["localhost", "127.0.0.1"].includes(url.hostname)
    || url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new Error("Plan compiler preparation requires the owned loopback server.");
  }
  const client = await request.newContext({
    baseURL: url.origin,
    storageState: { cookies: [], origins: [] },
  });
  try {
    for (const path of ["/api/auth/providers", "/api/auth/session", "/login", "/u/you"]) {
      const started = performance.now();
      const response = await client.get(path, { maxRedirects: 0 });
      try {
        if (response.status() !== 200) {
          throw new Error(`Plan compiler preparation: ${path} returned ${response.status()}.`);
        }
        console.info(`Plan dev compiler: GET ${path} 200 (${Math.round(performance.now() - started)}ms)`);
      } finally {
        await response.dispose();
      }
    }
  } finally {
    await client.dispose();
  }
}
