import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parse } from "yaml";

import {
  ALERT_WEBHOOK_ENV,
  resetAlertSink,
  sendAlert,
} from "@/lib/alertSink";
import { log } from "@/lib/log";

const URL_OK = "https://discord.com/api/webhooks/123/secret-token";
const env = { [ALERT_WEBHOOK_ENV]: URL_OK };

function okFetch() {
  return vi.fn(async () => new Response(null, { status: 204 }));
}

beforeEach(() => {
  resetAlertSink();
  vi.stubEnv("NEXT_DEPLOYMENT_ID", "dpl_alert");
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("sendAlert", () => {
  it("reports refused delivery without leaking the webhook or alert payload", async () => {
    const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetchImpl = vi.fn(async () => new Response("secret response body", { status: 403 }));
    await sendAlert({ source: "moderation", text: "private payload" }, { env, fetchImpl });
    const lines = warned.mock.calls.map(([line]) => String(line)).join("\n");
    expect(lines).toContain('"event":"alert.delivery_failed"');
    expect(lines).toContain('"status":403');
    for (const secret of [URL_OK, "secret-token", "secret response body", "private payload"]) {
      expect(lines).not.toContain(secret);
    }
    expect(sendAlert({ source: "moderation", text: "retry" }, { env, fetchImpl })).toBeNull();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("never throws when the request fails", async () => {
    const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetchImpl = vi.fn(async () => {
      throw new Error("network down");
    });
    await expect(sendAlert({ source: "x", text: "y" }, { env, fetchImpl })).resolves.toBeUndefined();
    expect(warned).toHaveBeenCalledWith(JSON.stringify({ event: "alert.delivery_failed", reason: "network" }));
    vi.stubGlobal("fetch", fetchImpl);
    await expect(sendAlert({ source: "z", text: "y" }, { env })).resolves.toBeUndefined();
  });
});

describe("the seams", () => {
  it("log() sends the event name, level, time and deployment id, and none of the line's fields", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubEnv(ALERT_WEBHOOK_ENV, URL_OK);
    const fetchMock = okFetch();
    vi.stubGlobal("fetch", fetchMock);
    const fields = {
      ownerId: "11111111-1111-4111-8111-111111111111",
      handle: "ripley_the_fox",
      objectKey: "pint-drops/11111111/photo.jpg",
      error: "row for ripley_the_fox could not be written",
    };

    log("error", "profile_cover.write_failed", fields, Date.UTC(2026, 9, 6, 7, 30));

    expect(String(consoleError.mock.calls[0]?.[0])).toContain(fields.handle);
    const body = JSON.parse(String(((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1]).body));
    expect(body.content).toBe(
      "[pubmax][profile_cover.write_failed][deployment dpl_alert] error at 2026-10-06T07:30:00.000Z",
    );
    for (const value of Object.values(fields)) expect(JSON.stringify(body)).not.toContain(value);
  });
});

type Workflow = {
  name?: string;
  on?: {
    schedule?: unknown;
    deployment_status?: unknown;
    workflow_run?: { workflows?: string[]; types?: string[] };
  };
  permissions?: unknown;
  jobs?: Record<
    string,
    {
      if?: string;
      env?: Record<string, string>;
      steps?: { uses?: string; run?: string }[];
    }
  >;
};

// Two kinds of run start with nobody watching: a schedule, and a production
// deployment's `deployment_status` (Production smoke and API performance fire
// after a Git-integration deploy). Ops review OPS-9 found the second kind
// missing, so a failed smoke after a deploy alerted nobody.
describe("every unattended workflow tells somebody when it fails", () => {
  const file = path.join(path.resolve(__dirname, ".."), ".github/workflows/alert-on-failure.yml");
  const alert = parse(readFileSync(file, "utf8")) as Workflow;
  const job = alert.jobs?.alert;

  describe("the post step, run by bash with curl and jq stubbed", () => {
    const run = job?.steps?.[0]?.run ?? "";
    let bin = "";

    beforeEach(() => {
      bin = mkdtempSync(path.join(os.tmpdir(), "alert-step-"));
      writeFileSync(path.join(bin, "jq"), '#!/bin/sh\nprintf \'{"content":"%s"}\' "$4"\n');
      writeFileSync(
        path.join(bin, "curl"),
        '#!/bin/sh\nprintf \'%s\\n\' "$@" > "$STUB_DIR/curl-args"\ncat > "$STUB_DIR/curl-body"\n',
      );
      chmodSync(path.join(bin, "jq"), 0o755);
      chmodSync(path.join(bin, "curl"), 0o755);
    });

    afterEach(() => {
      rmSync(bin, { recursive: true, force: true });
    });

    const step = (webhook: string) =>
      spawnSync("bash", ["--noprofile", "--norc", "-e", "-o", "pipefail", "-c", run], {
        encoding: "utf8",
        env: {
          NODE_ENV: "test",
          PATH: `${bin}:${process.env.PATH ?? ""}`,
          STUB_DIR: bin,
          ALERT_WEBHOOK_URL: webhook,
          ALERT_TEXT: "[pubmax][ci] Performance failed: https://github.com/run/1",
        },
      });

    it("posts the alert text to the webhook and never prints the URL", () => {
      const result = step(URL_OK);
      expect(result.status).toBe(0);
      const args = readFileSync(path.join(bin, "curl-args"), "utf8").trim().split("\n");
      expect(args.at(-1)).toBe(URL_OK);
      expect(readFileSync(path.join(bin, "curl-body"), "utf8")).toContain("Performance failed");
      expect(`${result.stdout}${result.stderr}`).not.toContain("secret-token");
    });
  });
});
