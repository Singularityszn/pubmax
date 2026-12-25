import { describe, expect, it } from "vitest";

import {
  ADMIN_SESSION_NOT_KEPT_MESSAGE,
  ADMIN_SESSION_UNCONFIRMED_MESSAGE,
  submitAdminToken,
} from "@/lib/adminSessionClient";
import { defined } from "@/__tests__/helpers/defined";

type Call = { input: string; init?: RequestInit };

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

/** A fetch that answers the POST first and the confirming GET second. */
function scriptedFetch(
  answers: ReadonlyArray<() => Promise<Response>>,
): { fetch: (input: string, init?: RequestInit) => Promise<Response>; calls: Call[] } {
  const calls: Call[] = [];
  let index = 0;
  return {
    calls,
    fetch: async (input, init) => {
      calls.push({ input, init });
      const answer = answers[index];
      index += 1;
      if (!answer) throw new Error(`unexpected request ${index}: ${input}`);
      return answer();
    },
  };
}

describe("submitAdminToken", () => {
  it("opens the console only after the session read says the cookie landed", async () => {
    const { fetch, calls } = scriptedFetch([
      async () => jsonResponse({ ok: true }),
      async () => jsonResponse({ authenticated: true }),
    ]);

    await expect(submitAdminToken("  secret  ", fetch)).resolves.toEqual({
      status: "open",
    });
    expect(calls).toHaveLength(2);
    expect(defined(calls[0]).input).toBe("/api/admin/session");
    expect(defined(calls[0]).input).not.toContain("secret");
    expect(defined(calls[0]).init?.method).toBe("POST");
    expect(defined(calls[0]).init?.body).toBe(JSON.stringify({ token: "secret" }));
    expect(defined(calls[0]).init?.credentials).toBe("include");
    expect(defined(calls[0]).init?.headers).toEqual({ "content-type": "application/json" });
    expect(JSON.stringify(defined(calls[0]).init?.headers)).not.toContain("secret");
    expect(defined(calls[1]).init?.method).toBe("GET");
    expect(defined(calls[1]).init?.credentials).toBe("include");
  });

  // THE REGRESSION: the POST answers 200 while the browser drops a `Secure`
  // cookie over plain HTTP. The old form reloaded on that 200 and met itself
  // again with nothing said.
  it("refuses with the HTTPS line when a 200 POST left no session behind", async () => {
    const { fetch, calls } = scriptedFetch([
      async () => jsonResponse({ ok: true }),
      async () => jsonResponse({ authenticated: false }),
    ]);

    await expect(submitAdminToken("secret", fetch)).resolves.toEqual({
      status: "refused",
      message: ADMIN_SESSION_NOT_KEPT_MESSAGE,
    });
    expect(calls).toHaveLength(2);
  });

  it("separates a confirm it could not run from a cookie that was dropped", async () => {
    const unreadable = scriptedFetch([
      async () => jsonResponse({ ok: true }),
      async () => new Response("nope", { status: 503 }),
    ]);
    await expect(submitAdminToken("secret", unreadable.fetch)).resolves.toEqual({
      status: "refused",
      message: ADMIN_SESSION_UNCONFIRMED_MESSAGE,
    });

    const offline = scriptedFetch([
      async () => jsonResponse({ ok: true }),
      async () => {
        throw new TypeError("network down");
      },
    ]);
    await expect(submitAdminToken("secret", offline.fetch)).resolves.toEqual({
      status: "refused",
      message: ADMIN_SESSION_UNCONFIRMED_MESSAGE,
    });

    const shapeless = scriptedFetch([
      async () => jsonResponse({ ok: true }),
      async () => jsonResponse({}),
    ]);
    await expect(submitAdminToken("secret", shapeless.fetch)).resolves.toEqual({
      status: "refused",
      message: ADMIN_SESSION_UNCONFIRMED_MESSAGE,
    });
  });
});
