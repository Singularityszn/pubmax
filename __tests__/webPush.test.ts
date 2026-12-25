import { afterEach, describe, expect, it, vi } from "vitest";

import { registerWebPush } from "@/lib/webPush";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

type BrowserHarnessOptions = Readonly<{
  requestPermission?: () => Promise<NotificationPermission>;
  ready?: Promise<Pick<ServiceWorkerRegistration, "pushManager">>;
  subscribe?: () => Promise<PushSubscription>;
  fetch?: typeof globalThis.fetch;
}>;

function browserHarness(options: BrowserHarnessOptions = {}) {
  const requestPermission = vi.fn(
    options.requestPermission ?? (async () => "granted" as NotificationPermission),
  );
  const subscription = {
    toJSON: () => ({
      endpoint: "https://updates.push.services.mozilla.com/wpush/v2/browser",
      expirationTime: null,
      keys: { p256dh: "A".repeat(87), auth: "B".repeat(22) },
    }),
  } as unknown as PushSubscription;
  const subscribe = vi.fn(options.subscribe ?? (async () => subscription));
  const getSubscription = vi.fn(async () => null);
  const ready = options.ready
    ?? Promise.resolve({ pushManager: { getSubscription, subscribe } } as unknown as Pick<
      ServiceWorkerRegistration,
      "pushManager"
    >);
  vi.stubGlobal("window", { PushManager: class {}, Notification: {} });
  vi.stubGlobal("Notification", { permission: "default", requestPermission });
  vi.stubGlobal("navigator", {
    serviceWorker: {
      ready,
    },
  });
  const fetch = vi.fn<typeof globalThis.fetch>(
    options.fetch ?? (async () => new Response(null, { status: 200 })),
  );
  vi.stubGlobal("fetch", fetch);
  return { requestPermission, subscribe, fetch, subscription };
}

async function flushRegistrationMicrotasks(): Promise<void> {
  for (let index = 0; index < 20; index += 1) await Promise.resolve();
}

describe("registerWebPush", () => {
  it("registers an identity-free subscription only when explicitly invoked", async () => {
    vi.stubEnv("NEXT_PUBLIC_VAPID_PUBLIC_KEY", "A".repeat(87));
    const { requestPermission, subscribe, fetch } = browserHarness();

    const token = await registerWebPush();
    expect(token).toMatch(/^webpush:/);
    expect(requestPermission).toHaveBeenCalledOnce();
    expect(subscribe).toHaveBeenCalledWith(expect.objectContaining({
      userVisibleOnly: true,
      applicationServerKey: expect.any(Uint8Array),
    }));
    expect(fetch).toHaveBeenCalledWith("/api/push-tokens", expect.objectContaining({
      method: "POST",
      body: expect.stringContaining('"platform":"web"'),
    }));
    const body = JSON.parse(String(fetch.mock.calls[0]?.[1]?.body));
    expect(body).toEqual({ token: expect.stringMatching(/^webpush:/), platform: "web" });
    expect(body).not.toHaveProperty("userId");
    expect(body).not.toHaveProperty("planId");
  });

  // The first tap must survive slow native setup. Live validation remained
  // pending at 80.6 s. Also check a longer wait so a raised cutoff cannot pass.
  it.each([31_800, 80_600, 180_000])("registers a first subscription after %i ms without another call", async (delayMs) => {
    vi.useFakeTimers();
    vi.stubEnv("NEXT_PUBLIC_VAPID_PUBLIC_KEY", "A".repeat(87));
    const slow: { resolve: (value: PushSubscription) => void } = { resolve: () => {} };
    const { subscribe, fetch, subscription } = browserHarness({
      subscribe: () => new Promise<PushSubscription>((resolve) => { slow.resolve = resolve; }),
    });

    const registration = registerWebPush();
    let settled = false;
    void registration.then(() => { settled = true; });
    await flushRegistrationMicrotasks();
    expect(subscribe).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(delayMs);
    expect(settled).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
    slow.resolve(subscription);

    await expect(registration).resolves.toMatch(/^webpush:/);
    expect(fetch).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not count a slow permission grant against the registration deadline", async () => {
    vi.useFakeTimers();
    vi.stubEnv("NEXT_PUBLIC_VAPID_PUBLIC_KEY", "A".repeat(87));
    let grant!: (permission: NotificationPermission) => void;
    const { fetch } = browserHarness({
      requestPermission: () => new Promise<NotificationPermission>((resolve) => {
        grant = resolve;
      }),
    });

    const registration = registerWebPush();
    await flushRegistrationMicrotasks();
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(15_000);
    grant("granted");

    await expect(registration).resolves.toMatch(/^webpush:/);
    expect(fetch).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });
});
