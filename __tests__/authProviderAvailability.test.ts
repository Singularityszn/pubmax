import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  guardSocialAuthProvider,
  loadClerkSocialAuthProviders,
  loadPhoneSignInAvailable,
  loadSocialAuthProviders,
  readSupabaseSocialAuthProviders,
  SOCIAL_AUTH_PROVIDERS_PATH,
} from "@/lib/authProviderAvailability";

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "publishable-key");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function settingsResponse(external: Record<string, boolean>): Response {
  return new Response(JSON.stringify({ external }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

function clerkEnvironmentResponse(
  social: Record<string, Record<string, unknown>>,
): Response {
  return new Response(JSON.stringify({ user_settings: { social } }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

function clerkPublishableKey(): string {
  return `pk_test_${Buffer.from("rare-trout-29.clerk.accounts.dev$").toString("base64")}`;
}

describe("Clerk social auth provider availability", () => {
  it("reads enabled social strategies from Clerk's environment", async () => {
    vi.stubEnv("NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY", clerkPublishableKey());
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      clerkEnvironmentResponse({
        oauth_google: { enabled: true, strategy: "oauth_google" },
        oauth_apple: { enabled: false, strategy: "oauth_apple" },
      }),
    );

    await expect(loadClerkSocialAuthProviders(fetchImpl)).resolves.toEqual({
      google: true,
      apple: false,
      microsoft: false,
    });
    expect(fetchImpl).toHaveBeenCalledWith(
      "https://rare-trout-29.clerk.accounts.dev/v1/environment",
      expect.objectContaining({
        cache: "no-store",
        signal: expect.any(AbortSignal),
      }),
    );
  });
});

function providerResponse(availability: {
  google: boolean;
  apple: boolean;
  microsoft: boolean;
}): Response {
  return new Response(JSON.stringify(availability), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

describe("same-origin social auth provider availability", () => {
  it("shares a refusal and allows the next provider read to recover", async () => {
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response("Too many requests", { status: 429 }))
      .mockResolvedValueOnce(Response.json({
        google: true, apple: false, microsoft: false, phone: true,
      }));

    await expect(Promise.all([
      loadSocialAuthProviders(fetchImpl),
      loadPhoneSignInAvailable(fetchImpl),
    ])).resolves.toEqual([null, null]);
    await expect(loadPhoneSignInAvailable(fetchImpl)).resolves.toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("gives up on a refusal body that stalls, so the provider read still settles", async () => {
    // withAuthFetchTimeout stops its clock when the headers arrive, so the
    // drain needs its own deadline or a stalled body holds sign-in pending.
    vi.useFakeTimers();
    try {
      const cancel = vi.fn();
      const stalled = new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode("{"));
          },
          cancel,
        }),
        { status: 503 },
      );
      const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(stalled);

      let settled = false;
      const read = loadSocialAuthProviders(fetchImpl).then((value) => {
        settled = true;
        return value;
      });
      await vi.advanceTimersByTimeAsync(14_999);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(1);

      await expect(read).resolves.toBeNull();
      expect(cancel).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  describe("App Review 4.8 in the iPhone app", () => {
    function inShell(platform: "ios" | "android"): void {
      vi.stubGlobal("window", {
        Capacitor: { isNativePlatform: () => true, getPlatform: () => platform },
      });
    }

    it("hides Google and Microsoft until Apple sign-in is on", async () => {
      inShell("ios");
      const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
        providerResponse({ google: true, apple: false, microsoft: true }),
      );

      await expect(loadSocialAuthProviders(fetchImpl, { fresh: true })).resolves.toEqual({
        google: false,
        apple: false,
        microsoft: false,
      });
    });

    it("shows every enabled provider once Apple sign-in is on", async () => {
      inShell("ios");
      const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
        providerResponse({ google: true, apple: true, microsoft: true }),
      );

      await expect(loadSocialAuthProviders(fetchImpl, { fresh: true })).resolves.toEqual({
        google: true,
        apple: true,
        microsoft: true,
      });
    });

    it("leaves the web and Android doors as the settings say", async () => {
      inShell("android");
      const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async () =>
        providerResponse({ google: true, apple: false, microsoft: true }),
      );
      const expected = { google: true, apple: false, microsoft: true };

      await expect(loadSocialAuthProviders(fetchImpl, { fresh: true })).resolves.toEqual(expected);
      vi.unstubAllGlobals();
      await expect(loadSocialAuthProviders(fetchImpl, { fresh: true })).resolves.toEqual(expected);
    });
  });
});

describe("Supabase social auth provider settings", () => {
  it("reads live settings with the public key and maps Google and Apple", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      settingsResponse({
        google: true,
        apple: false,
        email: true,
      }),
    );

    await expect(readSupabaseSocialAuthProviders(fetchImpl)).resolves.toEqual({
      google: true,
      apple: false,
      microsoft: false,
    });
    expect(fetchImpl).toHaveBeenCalledOnce();
    expect(fetchImpl).toHaveBeenCalledWith(
      "https://example.supabase.co/auth/v1/settings",
      expect.objectContaining({
        cache: "no-store",
        headers: { apikey: "publishable-key" },
        signal: expect.any(AbortSignal),
      }),
    );
  });
});

describe("social OAuth provider guard", () => {
  it("does not start Apple OAuth when provider settings cannot be read", async () => {
    const start = vi.fn().mockResolvedValue({ error: null });

    await expect(
      guardSocialAuthProvider("apple", start, async () => null),
    ).resolves.toEqual({
      availability: null,
      result: {
        error: "Apple sign-in isn't available right now. Use email instead.",
      },
    });
    expect(start).not.toHaveBeenCalled();
  });
});

describe("GET /api/auth/providers", () => {
  it("spends a per-address budget on the uncached recheck, which goes upstream every time", async () => {
    vi.stubEnv("SUPABASE_URL", "");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>().mockResolvedValue(
        settingsResponse({ google: true, apple: false, azure: false }),
      ),
    );
    const { GET } = await import("@/app/api/auth/providers/route");
    const fresh = () =>
      GET(
        new Request("http://localhost/api/auth/providers?fresh=1", {
          headers: { "x-forwarded-for": "198.51.100.30" },
        }),
      );

    let last: Response | null = null;
    for (let i = 0; i < 31; i += 1) last = await fresh();
    expect(last?.status).toBe(429);
    expect(last?.headers.get("cache-control")).toBe("no-store");
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(30);
  });
});

describe("phone sign-in availability", () => {
  it("loads the flag from the same-origin route and treats anything else as unknown", async () => {
    const open = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ google: false, apple: false, microsoft: false, phone: true }), { status: 200 }),
    );
    await expect(loadPhoneSignInAvailable(open)).resolves.toBe(true);
    expect(open).toHaveBeenCalledWith(SOCIAL_AUTH_PROVIDERS_PATH, expect.objectContaining({ credentials: "same-origin" }));

    const older = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ google: false, apple: false, microsoft: false }), { status: 200 }),
    );
    await expect(loadPhoneSignInAvailable(older)).resolves.toBeNull();

    const refused = vi.fn<typeof fetch>().mockResolvedValue(new Response("no", { status: 503 }));
    await expect(loadPhoneSignInAvailable(refused)).resolves.toBeNull();
  });
});
