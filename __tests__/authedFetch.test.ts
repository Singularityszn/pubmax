import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/authClient", () => ({
  getAccessToken: vi.fn(async () => "test-jwt-token"),
}));

import { getAccessToken } from "@/lib/authClient";
import {
  authedActionFetch,
  authedActionJson,
  authedFetch,
  publishAuthActionState,
  signedInActionFetch,
} from "@/lib/authedFetch";
import {
  setProviderIdentity,
} from "@/lib/authProviderRevision";

beforeEach(() => {
  vi.mocked(getAccessToken).mockReset().mockResolvedValue("test-jwt-token");
  publishAuthActionState({ status: "signed-out", identityResolved: true });
  setProviderIdentity("supabase", null);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("authedFetch (Wave I2)", () => {
  it("sends an explicit seat capability without reading account credentials", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("ok"));
    const controller = new AbortController();
    await authedFetch("/api/plans/seat/live-location", {
      signal: controller.signal,
      headers: { authorization: "Bearer unrelated-account" },
    }, { requiresIdentity: false, bearerCapability: "plan-seat" });
    const init = fetchSpy.mock.calls[0]?.[1] as RequestInit;
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer plan-seat");
    expect(getAccessToken).not.toHaveBeenCalled();
    controller.abort();
    expect(init.signal?.aborted).toBe(true);
  });

  it("removes account credentials from public requests without a capability", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("ok"));
    await authedFetch("/api/public", {
      headers: { authorization: "Bearer unrelated-account" },
    }, { requiresIdentity: false });
    const init = fetchSpy.mock.calls[0]?.[1] as RequestInit;
    expect(new Headers(init.headers).get("authorization")).toBeNull();
    expect(getAccessToken).not.toHaveBeenCalled();
  });

  it("attaches Authorization Bearer when a token is available", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("ok"));
    await authedFetch("/api/messages?handle=ken", {}, { requiresIdentity: true });
    expect(getAccessToken).toHaveBeenCalled();
    const init = fetchSpy.mock.calls[0]?.[1] as RequestInit;
    const headers = new Headers(init.headers);
    expect(headers.get("authorization")).toBe("Bearer test-jwt-token");
    fetchSpy.mockRestore();
  });

  it("does not let an account A action use account B auth after switch unmounts its owner", async () => {
    let resolveToken!: (token: string | null) => void;
    const token = new Promise<string | null>((resolve) => {
      resolveToken = resolve;
    });
    setProviderIdentity("supabase", "account-a");
    publishAuthActionState({ status: "signed-in", identityResolved: true });
    vi.mocked(getAccessToken).mockReturnValueOnce(token);
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("ok"));
    const owner = new AbortController();

    const request = authedActionFetch("/api/identity/onboarding", {
      method: "POST",
      signal: owner.signal,
    }, { requiresIdentity: true });
    const rejection = expect(request).rejects.toMatchObject({ name: "AbortError" });
    await Promise.resolve();

    setProviderIdentity("supabase", "account-b");
    owner.abort();
    resolveToken("account-b-token");

    await rejection;
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("does not send a queued action under a newer provider identity while readiness settles", async () => {
    setProviderIdentity("supabase", "account-a");
    publishAuthActionState({ status: "unknown", identityResolved: false });
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("ok"));
    const request = authedActionFetch("/api/presence", {
      method: "POST",
    }, { requiresIdentity: true });
    const rejection = expect(request).rejects.toMatchObject({ name: "AbortError" });
    await Promise.resolve();

    setProviderIdentity("supabase", "account-b");

    await rejection;
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("aborts an account A action already in flight when the account changes", async () => {
    setProviderIdentity("supabase", "account-a");
    publishAuthActionState({ status: "signed-in", identityResolved: true });
    vi.mocked(getAccessToken).mockResolvedValueOnce("account-a-token");
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(
      (_input, init) => new Promise<Response>((_resolve, reject) => {
        const signal = init?.signal;
        if (!signal) throw new Error("Account-bound fetch signal missing.");
        signal.addEventListener(
          "abort",
          () => reject(new DOMException("The operation was aborted.", "AbortError")),
          { once: true },
        );
      }),
    );

    const request = authedActionFetch("/api/social/tags", { method: "POST" }, { requiresIdentity: true });
    const rejection = expect(request).rejects.toMatchObject({ name: "AbortError" });
    await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledOnce());

    const init = fetchSpy.mock.calls[0]?.[1] as RequestInit;
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer account-a-token");
    setProviderIdentity("supabase", "account-b");

    await rejection;
    const actionSignal = fetchSpy.mock.calls[0]?.[1]?.signal;
    expect(actionSignal?.aborted).toBe(true);
  });

  it("rejects parsed account A JSON after an identity switch without relying on source abort", async () => {
    setProviderIdentity("supabase", "account-a");
    publishAuthActionState({ status: "signed-in", identityResolved: true });
    vi.mocked(getAccessToken).mockResolvedValueOnce("account-a-token");
    let bodyController!: ReadableStreamDefaultController<Uint8Array>;
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(new ReadableStream<Uint8Array>({
        start(controller) {
          bodyController = controller;
        },
      }), {
        headers: { "content-type": "application/json" },
      }),
    );

    const read = authedActionJson<{ owner: string }>("/api/social/posts", {}, { requiresIdentity: true });
    const rejection = expect(read).rejects.toMatchObject({ name: "AbortError" });
    await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledOnce());

    setProviderIdentity("supabase", "account-b");
    bodyController.enqueue(new TextEncoder().encode('{"owner":"account-a"}'));
    bodyController.close();

    await rejection;
  });

  it("attaches the account bearer to a signed-in-only action", async () => {
    publishAuthActionState({ status: "signed-in", identityResolved: true });
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("ok"));

    await signedInActionFetch("/api/plans/example/session", { method: "PATCH" });

    const init = fetchSpy.mock.calls[0]?.[1] as RequestInit;
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer test-jwt-token");
  });
});
