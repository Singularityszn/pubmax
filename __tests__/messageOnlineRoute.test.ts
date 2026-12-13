import { beforeEach, expect, it, vi } from "vitest";

const fakes = vi.hoisted(() => ({ beat: vi.fn(), setVisible: vi.fn(), read: vi.fn(), readOnlineHandles: vi.fn(), limited: vi.fn(), readLimited: vi.fn() }));
vi.mock("@/lib/messageAuth", () => ({ requireLinkedActor: async (request: Request) => request.headers.get("authorization") === "Bearer alice" ? { ok: true, userId: "alice-id", handle: "alice" } : { ok: false, status: 401, error: "Sign in to message." } }));
vi.mock("@/lib/profileOwnership", () => ({ gateHandleAction: async () => ({ allowed: true }) }));
vi.mock("@/lib/messageSafety.server", () => ({ messageSuspendedRefusal: async () => null }));
vi.mock("@/lib/pintDrops", () => ({ isLimited: fakes.limited, isRateLimited: fakes.readLimited }));
vi.mock("@/lib/messageOnlineStore.server", () => ({ messageOnlineStore: () => fakes, readOnlineHandles: fakes.readOnlineHandles }));

import { POST } from "@/app/api/message-online/route";

beforeEach(() => {
  vi.clearAllMocks();
  fakes.limited.mockResolvedValue(false);
  fakes.readLimited.mockReturnValue(false);
  fakes.read.mockResolvedValue(new Map());
  fakes.readOnlineHandles.mockResolvedValue([]);
});

it("uses the verified account rather than an asserted account id", async () => {
  const response = await POST(new Request("http://localhost/api/message-online", {
    method: "POST", headers: { authorization: "Bearer alice", "content-type": "application/json" },
    body: JSON.stringify({ action: "beat", userId: "bob-id" }),
  }));
  expect(response.status).toBe(200);
  expect(fakes.beat).toHaveBeenCalledWith("alice-id");
  expect(fakes.limited.mock.calls[0]?.[0]).toMatch(/^message-online:beat:[a-f0-9]{64}$/);
  expect(fakes.limited.mock.calls[0]?.[2]).toBe(600);
  expect(fakes.readLimited.mock.calls[0]?.[0]).not.toContain("alice-id");
  expect(fakes.readOnlineHandles).toHaveBeenCalledWith("alice-id", "alice");
});

it("never saves a privacy choice when storage is unavailable", async () => {
  fakes.setVisible.mockRejectedValueOnce(new Error("missing schema"));
  const response = await POST(new Request("http://localhost/api/message-online", {
    method: "POST", headers: { authorization: "Bearer alice", "content-type": "application/json" },
    body: JSON.stringify({ action: "setting", visible: false }),
  }));
  expect(response.status).toBe(503);
  expect(fakes.limited.mock.calls[0]?.[0]).toMatch(/^message-online:setting:[a-f0-9]{64}$/);
  expect(fakes.limited.mock.calls[0]?.[2]).toBe(20);
});

it("does not expose online state to an anonymous caller", async () => {
  const response = await POST(new Request("http://localhost/api/message-online", { method: "POST", body: '{"action":"beat"}' }));
  expect(response.status).toBe(401);
  expect(fakes.readOnlineHandles).not.toHaveBeenCalled();
});


it("refuses a limited heartbeat before reading or writing online state", async () => {
  fakes.limited.mockResolvedValueOnce(true);
  const response = await POST(new Request("http://localhost/api/message-online", {
    method: "POST", headers: { authorization: "Bearer alice", "content-type": "application/json" },
    body: '{"action":"beat"}',
  }));
  expect(response.status).toBe(429);
  expect(fakes.beat).not.toHaveBeenCalled();
  expect(fakes.readOnlineHandles).not.toHaveBeenCalled();
});
