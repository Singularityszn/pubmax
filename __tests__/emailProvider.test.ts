import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The email provider seam (lib/emailProvider.ts): env-based selection mirrors
// storeBackend.selectStore and pushProvider.selectPushProvider. No live Resend:
// selection is driven with vi.stubEnv, exactly like the push suite, and the
// Resend transport is driven through an injected fetch.
import {
  createResendEmailProvider,
  RESEND_SEND_URL,
  resendEmailProvider,
  selectEmailProvider,
  type EmailMessage,
  type ResendConfig,
} from "@/lib/emailProvider";

const RESEND_ENV = {
  RESEND_API_KEY: "re_test_123",
  EMAIL_FROM: "hello@pubmaxxing.com",
};

const CONFIG: ResendConfig = {
  apiKey: "re_secret_key_do_not_log_7f3a",
  from: "PUBMAXX <hello@pubmaxxing.com>",
};

function stubResendEnv(): void {
  for (const [k, v] of Object.entries(RESEND_ENV)) vi.stubEnv(k, v);
}

const MSG: EmailMessage = {
  to: "drinker@example.com",
  subject: "Your week in pints",
  html: "<p>hi</p>",
  text: "hi",
};

type FetchCall = { input: string; init: RequestInit };

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

/** A fetch double that records every call and answers from `answer`. */
function recordingFetch(answer: (call: FetchCall) => Response | Promise<Response>) {
  const calls: FetchCall[] = [];
  const fetch = vi.fn(async (input: string, init: RequestInit) => {
    const call = { input, init };
    calls.push(call);
    return answer(call);
  });
  return { fetch, calls };
}

function headersOf(call: FetchCall | undefined): Record<string, string> {
  return (call?.init.headers ?? {}) as Record<string, string>;
}

function bodyOf(call: FetchCall | undefined): Record<string, unknown> {
  return JSON.parse(String(call?.init.body)) as Record<string, unknown>;
}

// Every line any logger wrote during a test, joined, so a test can prove what
// never reached a log.
let logged: string[] = [];

beforeEach(() => {
  logged = [];
  for (const method of ["log", "info", "warn", "error"] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      logged.push(args.map(String).join(" "));
    });
  }
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("selectEmailProvider", () => {
  it("chooses the Resend provider once both env keys exist", () => {
    stubResendEnv();
    expect(selectEmailProvider()).toBe(resendEmailProvider);
  });
});

describe("resendEmailProvider keyless", () => {
  it("skips when the key is present but blank after trimming", async () => {
    vi.stubEnv("RESEND_API_KEY", "   ");
    vi.stubEnv("EMAIL_FROM", RESEND_ENV.EMAIL_FROM);
    const { fetch, calls } = recordingFetch(() => jsonResponse(200, { id: "x" }));
    const provider = createResendEmailProvider({ fetch });
    const results = await provider.send([MSG]);
    expect(results[0]?.status).toBe("skipped");
    expect(calls).toHaveLength(0);
  });
});

describe("resendEmailProvider transport", () => {
  it("POSTs one request per message to the Resend endpoint and returns the id", async () => {
    const { fetch, calls } = recordingFetch(() =>
      jsonResponse(200, { id: "49a3999c-0ce1-4ea6-ab68-afcd6dc2e794" }),
    );
    const provider = createResendEmailProvider({ fetch, config: () => CONFIG });

    const results = await provider.send([MSG]);

    expect(results).toEqual([
      { to: MSG.to, status: "sent", id: "49a3999c-0ce1-4ea6-ab68-afcd6dc2e794" },
    ]);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.input).toBe(RESEND_SEND_URL);
    expect(RESEND_SEND_URL).toBe("https://api.resend.com/emails");
    expect(calls[0]?.init.method).toBe("POST");
    expect(calls[0]?.init.signal).toBeInstanceOf(AbortSignal);
    const headers = headersOf(calls[0]);
    expect(headers.Authorization).toBe(`Bearer ${CONFIG.apiKey}`);
    expect(headers["Content-Type"]).toBe("application/json");
    expect(headers["User-Agent"]).toMatch(/\S/);
    expect(bodyOf(calls[0])).toEqual({
      from: CONFIG.from,
      to: [MSG.to],
      subject: MSG.subject,
      html: MSG.html,
      text: MSG.text,
    });
  });

  it("sends the Idempotency-Key header only when the caller supplies one", async () => {
    const { fetch, calls } = recordingFetch(() => jsonResponse(200, { id: "abc-3" }));
    const provider = createResendEmailProvider({ fetch, config: () => CONFIG });

    await provider.send([
      { ...MSG, idempotencyKey: "plan-reminder/plan_42/user_7" },
      { ...MSG, to: "second@example.com" },
    ]);

    expect(headersOf(calls[0])["Idempotency-Key"]).toBe("plan-reminder/plan_42/user_7");
    expect(headersOf(calls[1])).not.toHaveProperty("Idempotency-Key");
    // The key is a request header, never part of the email itself.
    expect(JSON.stringify(bodyOf(calls[0]))).not.toContain("plan-reminder");
  });
});

describe("resendEmailProvider failures", () => {
  it.each([
    [401, "validation_error", "API key is invalid"],
    [403, "validation_error", "The pubmaxxing.com domain is not verified."],
    [403, "validation_error", "You can only send testing emails to your own email address (owner@example.com)."],
    [409, "concurrent_idempotent_requests", "Another request is in progress."],
    [429, "rate_limit_exceeded", "Wait a moment, then try again."],
    [429, "daily_quota_exceeded", "You have exceeded your daily email sending quota."],
    [500, "application_error", "An unexpected error occurred."],
  ])("treats a %i %s as a retryable error, never an invalid address", async (status, name, message) => {
    const { fetch } = recordingFetch(() => jsonResponse(status, { statusCode: status, name, message }));
    const provider = createResendEmailProvider({ fetch, config: () => CONFIG });

    const results = await provider.send([MSG]);

    expect(results).toEqual([{ to: MSG.to, status: "error", reason: `resend_http_${status}_${name}` }]);
    // Resend's own message can echo an address, so it never reaches a log.
    expect(logged.join("\n")).not.toContain(message);
  });
});

describe("resendEmailProvider logs", () => {
  it("never logs the API key or a full recipient address", async () => {
    let n = 0;
    const fetch = vi.fn(async (_input: string, init: RequestInit) => {
      n += 1;
      if (n === 1) return jsonResponse(200, { id: "ok-1" });
      if (n === 2) return jsonResponse(403, { name: "validation_error", message: "domain not verified" });
      // A transport error that echoes the key and the auth header: the worst case.
      const auth = (init.headers as Record<string, string>).Authorization;
      throw new Error(`connect failed with ${auth} using key ${CONFIG.apiKey}`);
    });
    const provider = createResendEmailProvider({ fetch, config: () => CONFIG });

    const results = await provider.send([
      { ...MSG, to: "first.person@example.com" },
      { ...MSG, to: "second.person@example.com" },
      { ...MSG, to: "third.person@example.com" },
      { ...MSG, to: "fourth person@example" },
    ]);

    expect(results.map((r) => r.status)).toEqual(["sent", "error", "error", "invalid"]);
    const all = logged.join("\n");
    expect(all.length).toBeGreaterThan(0);
    expect(all).not.toContain(CONFIG.apiKey);
    for (const address of [
      "first.person@example.com",
      "second.person@example.com",
      "third.person@example.com",
      "fourth person@example",
    ]) {
      expect(all).not.toContain(address);
    }
    // The masked form is what an operator reads instead.
    expect(all).toContain("s…@example.com");
    expect(all).toContain("t…@example.com");
    // The batch is summarised once, with counts only.
    expect(all).toMatch(/"event":"email_provider.batch".*"messages":4.*"sent":1.*"invalid":1.*"failed":2/);
  });
});
