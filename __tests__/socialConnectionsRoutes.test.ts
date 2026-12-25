import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/serverEnv", () => ({ assertServerEnv: () => {} }));
vi.mock("@/lib/supabase", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/supabase")>();
  return { ...actual, isSupabaseConfigured: () => false, requiresSupabaseStore: () => false };
});
const authState = vi.hoisted(() => ({ userId: null as string | null }));
vi.mock("@/lib/authServer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/authServer")>();
  return { ...actual, callerUserId: async () => authState.userId };
});

import { GET as listConnections } from "@/app/api/social-connections/route";
import {
  POST as connect,
  DELETE as disconnect,
} from "@/app/api/social-connections/[provider]/route";
import { __resetMemorySocialConnections } from "@/lib/socialConnectionStore";
import * as pintDrops from "@/lib/pintDrops";

function request(path: string, method = "GET", body?: unknown): Request {
  return new Request(`http://localhost${path}`, {
    method,
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
}

const instagramParams = { params: Promise.resolve({ provider: "instagram" }) };

beforeEach(() => {
  delete process.env.PUBMAX_SOCIAL_FRIENDS_LAUNCH;
  authState.userId = null;
  __resetMemorySocialConnections();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("social connection APIs", () => {
  it("limits the address before reading a connection request", async () => {
    authState.userId = "owner-1";
    const limit = vi.spyOn(pintDrops, "isLimited").mockResolvedValueOnce(true);
    const body = new Request("http://localhost/api/social-connections/instagram", { method: "POST", body: "{" });
    try { expect((await connect(body, instagramParams)).status).toBe(429); expect(body.bodyUsed).toBe(false); }
    finally { limit.mockRestore(); }
  });

  it("requires an authenticated account", async () => {
    const response = await listConnections(request("/api/social-connections"));
    expect(response.status).toBe(401);
  });

  it("connects and disconnects a manual personal Instagram link", async () => {
    authState.userId = "user-1";
    let response = await connect(
      request("/api/social-connections/instagram", "POST", {
        mode: "manual",
        accountKind: "personal",
        profileUrl: "https://instagram.com/night.owl",
      }),
      instagramParams,
    );
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({
      connection: {
        provider: "instagram",
        mode: "manual",
        accountKind: "personal",
        username: "night.owl",
        status: "connected",
      },
    });

    response = await listConnections(request("/api/social-connections"));
    const body = await response.json();
    expect(body.connections).toHaveLength(1);
    expect(JSON.stringify(body)).not.toContain("Token");

    response = await disconnect(
      request("/api/social-connections/instagram", "DELETE"),
      instagramParams,
    );
    expect(response.status).toBe(204);
    response = await listConnections(request("/api/social-connections"));
    expect(await response.json()).toMatchObject({
      connections: [],
      providers: { instagram: { manual_link: true, oauth_identity: false } },
    });
  });

  it("does not let deployed credentials enable uncertified OAuth", async () => {
    authState.userId = "user-1";
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://pubmaxxing.com");
    vi.stubEnv("X_CLIENT_ID", "client-id");
    vi.stubEnv("X_CLIENT_SECRET", "client-secret");
    vi.stubEnv("SOCIAL_CONNECTION_ENCRYPTION_KEY", "x".repeat(32));

    const response = await connect(
      new Request(
        "https://chengdu-pubmax69.vercel.app/api/social-connections/x",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ mode: "oauth" }),
        },
      ),
      { params: Promise.resolve({ provider: "x" }) },
    );

    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      code: "SOCIAL_PROVIDER_UNAVAILABLE",
      retryable: false,
    });
  });
});

it("requires the owner to explicitly change discovery consent", async () => {
  authState.userId = "owner-1";
  await connect(request("/api/social-connections/instagram", "POST", { mode: "manual", value: "nightowl" }), instagramParams);
  expect((await (await listConnections(request("/api/social-connections"))).json()).connections[0].discoverable).toBe(false);
  expect((await connect(request("/api/social-connections/instagram", "POST", { action: "set_discoverable", username: "nightowl", discoverable: true }), instagramParams)).status).toBe(200);
  authState.userId = "other-owner";
  expect((await connect(request("/api/social-connections/instagram", "POST", { action: "set_discoverable", username: "nightowl", discoverable: false }), instagramParams)).status).toBe(503);
  authState.userId = "owner-1";
  expect((await (await listConnections(request("/api/social-connections"))).json()).connections[0].discoverable).toBe(true);
  expect((await connect(request("/api/social-connections/instagram", "POST", { action: "set_discoverable", username: "nightowl", discoverable: "true" }), instagramParams)).status).toBe(400);
  authState.userId = null;
  expect((await connect(request("/api/social-connections/instagram", "POST", { action: "set_discoverable", username: "nightowl", discoverable: true }), instagramParams)).status).toBe(401);
});
