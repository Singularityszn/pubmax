import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const limiter = vi.hoisted(() => ({ limited: false }));

vi.mock("@/lib/clientErrorRateLimit", () => ({
  isClientErrorLimited: vi.fn(async () => limiter.limited),
}));

import { POST } from "@/app/api/client-error/route";
import { isClientErrorLimited } from "@/lib/clientErrorRateLimit";
import { defined } from "@/__tests__/helpers/defined";

// GAP 16. POST /api/client-error is public and unauthenticated by design: a
// WebView that has just thrown cannot prove anything first. What holds it
// honest is that it stores nothing, answers 204 to everything, spends a
// per-IP budget through isLimited, and rebuilds the report SERVER-SIDE through
// the same module the browser used, so a hand-rolled POST cannot describe
// itself differently from the reporter.

function post(body: unknown, init: RequestInit = {}): Request {
  return new Request("https://pubmaxxing.com/api/client-error", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
    ...init,
  });
}

let warn: ReturnType<typeof vi.spyOn>;

function loggedReports(): Record<string, unknown>[] {
  const calls = warn.mock.calls as unknown as unknown[][];
  return calls
    .map((call) => String(call[0]))
    .filter((line) => line.startsWith("[pubmax-client-error] "))
    .map((line) => JSON.parse(line.replace("[pubmax-client-error] ", "")) as Record<string, unknown>);
}

beforeEach(() => {
  limiter.limited = false;
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("POST /api/client-error", () => {
  it("logs one redacted line and answers 204 with no store", async () => {
    const res = await POST(
      post({
        kind: "error",
        name: "TypeError",
        message: "Failed to fetch https://pubmaxxing.com/map?sel=venue-1",
        path: "/u/some-drinker",
        shell: "native",
      }),
    );

    expect(res.status).toBe(204);
    expect(res.headers.get("cache-control")).toBe("no-store");

    const [report] = loggedReports();
    expect(report).toMatchObject({
      kind: "error",
      name: "TypeError",
      message: "Failed to fetch <url>",
      route: "/u/[handle]",
      shell: "native",
    });
    // The server owns the timestamp, and nothing else rides along.
    expect(typeof defined(report).ts).toBe("string");
    expect(Object.keys(defined(report)).sort()).toEqual(["kind", "message", "name", "route", "shell", "ts"]);
  });

  it("redacts again on arrival, because a direct POST is not the reporter", async () => {
    await POST(
      post({
        kind: "unhandledrejection",
        name: "Error",
        message: "no account for drinker@example.com token=abcdef123456",
        path: "/map",
        shell: "web",
      }),
    );

    const [report] = loggedReports();
    expect(defined(report).message).not.toContain("drinker@example.com");
    expect(defined(report).message).not.toContain("abcdef123456");
  });

  it("spends the per-IP budget and logs nothing when over it", async () => {
    limiter.limited = true;

    const res = await POST(post({ kind: "error", message: "boom", path: "/map" }));

    expect(res.status).toBe(204);
    expect(isClientErrorLimited).toHaveBeenCalled();
    expect(loggedReports()).toHaveLength(0);
  });

  it("drops a crawler report before the limiter, and never a person's", async () => {
    const iphone = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)";
    const pixel = "Mozilla/5.0 (Linux; Android 15; Pixel 9; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/140.0.0.0 Mobile Safari/537.36";
    const send = async (userAgent?: string) => {
      vi.mocked(isClientErrorLimited).mockClear();
      warn.mockClear();
      const headers = { "content-type": "application/json", ...(userAgent ? { "user-agent": userAgent } : {}) };
      const res = await POST(post({ kind: "error", message: "boom", path: "/map" }, { headers }));
      expect(res.status).toBe(204);
      return [vi.mocked(isClientErrorLimited).mock.calls.length, loggedReports().length];
    };

    for (const crawler of [
      "meta-externalagent/1.1 (+https://developers.facebook.com/docs/sharing/webmasters/crawler)",
      "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)",
      "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
    ]) expect(await send(crawler), crawler).toEqual([0, 0]);

    for (const person of [
      undefined,
      `${iphone} Version/18.5 Mobile/15E148 Safari/604.1`,
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36",
      `${iphone} Mobile/15E148 [FBAN/FBIOS;FBAV/520.0.0.38.101;FBDV/iPhone16,1;FBSV/18.5]`,
      `${pixel} [FB_IAB/FB4A;FBAV/520.0.0.38.101;]`,
      `${iphone} Mobile/15E148 Instagram 390.0.0.28.85 (iPhone16,1; iOS 18_5; en_GB; scale=3.00)`,
      `${pixel} Instagram 390.0.0.28.85 Android (35/15; 420dpi; 1080x2424; Google/google; Pixel 9; tokay; en_GB)`,
      `${iphone} Mobile/15E148 [FBAN/MessengerForiOS;FBAV/515.0.0.40.108;FBDV/iPhone16,1;FBSV/18.5]`,
      `${pixel} [FB_IAB/Orca-Android;FBAV/515.0.0.40.108;]`,
      `${iphone} Mobile/15E148 Barcelona 390.0.0.28.85 (iPhone16,1; iOS 18_5; en_GB; scale=3.00)`,
      `${iphone} Mobile/15E148 PUBMAXXING-App`,
      `${pixel} PUBMAXXING-App`,
    ]) expect(await send(person), person).toEqual([1, 1]);
  });

  it("drops malformed and unreportable bodies alike", async () => {
    for (const body of ["not json", JSON.stringify(null), JSON.stringify([1, 2]), { kind: "crash", message: "boom" }, { kind: "error", message: "" }]) {
      const res = await POST(post(body));
      expect(res.status).toBe(204);
    }
    expect(loggedReports()).toHaveLength(0);
  });

  it("never takes a URL as the route, whatever a caller posts", async () => {
    await POST(
      post({
        kind: "error",
        message: "boom",
        path: "https://pubmaxxing.com/messages/conv-1?token=abc",
        shell: "web",
      }),
    );

    expect(defined(loggedReports()[0]).route).toBeNull();
  });
});
