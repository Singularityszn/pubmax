import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Each scheduled job reports one `cron_run` event to PostHog per real run, so a
// failing or silent job raises the PostHog alert instead of going unseen.

const posthog = vi.fn();

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN", "phc_test");
  posthog.mockReset().mockResolvedValue({ ok: true });
  vi.stubGlobal("fetch", posthog);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function runs(): Promise<Array<Record<string, unknown>>> {
  await Promise.resolve();
  return posthog.mock.calls
    .map(([, init]) => JSON.parse(String((init as RequestInit).body)))
    .filter((body) => body.event === "cron_run")
    .map((body) => body.properties);
}

async function run(handler: () => Promise<Response>) {
  const { withCronRun } = await import("@/lib/cronRun");
  const route = withCronRun("refresh-weather", handler);
  return route(new Request("https://pubmaxxing.com/api/cron/refresh-weather"));
}

describe("withCronRun", () => {
  it("reports a 200 with ok true as a success and returns the handler's response", async () => {
    const response = await run(async () => Response.json({ ok: true, refreshed: 3 }));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, refreshed: 3 });
    await vi.waitFor(async () => expect(await runs()).toHaveLength(1));
    const [props] = await runs();
    expect(props).toMatchObject({
      job: "refresh-weather",
      outcome: "success",
      http_status: 200,
      distinct_id: "pubmaxx-cron",
      $process_person_profile: false,
    });
    expect(props!.duration_ms).toEqual(expect.any(Number));
  });

  it("reports a 5xx and a 200 that says ok false as failures", async () => {
    await run(async () => Response.json({ ok: false }, { status: 503 }));
    await run(async () => Response.json({ ok: false, error: "registry unavailable" }));

    await vi.waitFor(async () => expect(await runs()).toHaveLength(2));
    expect((await runs()).map(({ outcome, http_status }) => [outcome, http_status])).toEqual([
      ["failure", 503],
      ["failure", 200],
    ]);
  });

  it("reports a thrown job as a failure and still throws", async () => {
    await expect(run(async () => {
      throw new Error("store down: secret detail");
    })).rejects.toThrow("store down");

    await vi.waitFor(async () => expect(await runs()).toHaveLength(1));
    const [props] = await runs();
    expect(props).toMatchObject({ job: "refresh-weather", outcome: "failure", http_status: 500 });
    expect(JSON.stringify(props)).not.toContain("secret detail");
  });

  it("reports nothing for a request the cron gate refused", async () => {
    const response = await run(async () => Response.json({ error: "no" }, { status: 401 }));

    expect(response.status).toBe(401);
    await Promise.resolve();
    expect(await runs()).toEqual([]);
  });
});
