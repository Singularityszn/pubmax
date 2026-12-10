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
    for (const [path, rsc, expectedStatus] of [
      ["/api/auth/providers", false, 200],
      ["/api/auth/session", false, 200],
      // Compile the handle check before signed-in profile reads compete for Turbopack.
      ["/api/identity/handle/availability?handle=compiler_probe", false, 401],
      // The first pub opens these routes together and triggers Fast Refresh during its tab tap.
      ["/api/venue/venue-xjf3n0", false, 200],
      ["/api/price-submit?venueId=venue-xjf3n0", false, 200],
      ["/api/pint-drops?venueId=venue-xjf3n0", false, 200],
      ["/api/whats-on", false, 200],
      ["/api/deal-prices", false, 400],
      ["/api/venue-photos", false, 400],
      ["/api/venues/venue-xjf3n0/occupancy", false, 200],
      ["/api/last-train", false, 400],
      ["/api/operator-facts", false, 400],
      ["/api/spoons-value", false, 400],
      ["/api/weather-recommendations", false, 400],
      ["/api/area-news", false, 400],
      ["/api/hygiene", false, 200],
      ["/api/kitchen-reports", false, 400],
      ["/api/heritage", false, 400],
      ["/api/citymcp/places", false, 400],
      ["/login", false, 200],
      ["/u/you", false, 200],
      ["/map?_rsc=", true, 200],
      ["/login?_rsc=", true, 200],
    ] as const) {
      const started = performance.now();
      const response = await client.get(path, {
        maxRedirects: 0,
        headers: rsc ? { RSC: "1" } : undefined,
      });
      try {
        if (response.status() !== expectedStatus) {
          throw new Error(`Plan server-payload preparation: ${path} returned ${response.status()}.`);
        }
        if (rsc && (response.headers()["content-type"]?.split(";")[0].trim() !== "text/x-component"
          || !(await response.body()).length)) {
          throw new Error(`Plan server-payload preparation: ${path} did not return a nonempty RSC payload.`);
        }
        console.info(`Plan dev payload: GET ${path} ${expectedStatus} (${Math.round(performance.now() - started)}ms)`);
      } finally {
        await response.dispose();
      }
    }
  } finally {
    await client.dispose();
  }
}
