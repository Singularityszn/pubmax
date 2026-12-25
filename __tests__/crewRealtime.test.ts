import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let statusHandler: ((status: string) => void) | null = null;

const channel = {
  on(_event: string, _filter: unknown) {
    return this;
  },
  subscribe(handler: (status: string) => void) {
    statusHandler = handler;
    return this;
  },
};
const client = { channel: () => channel, removeChannel: vi.fn() };

vi.mock("@/lib/authClient", () => ({
  getSupabaseBrowser: () => client,
  isAuthConfigured: () => true,
}));

import { subscribeToPlanCrew } from "@/lib/crewRealtime";

beforeEach(() => {
  vi.useFakeTimers();
  statusHandler = null;
  client.removeChannel.mockClear();
});
afterEach(() => vi.useRealTimers());

describe("Plan crew realtime", () => {
  it("keeps a safety poll when RLS makes a subscribed channel silent", () => {
    const poll = vi.fn();
    const unsubscribe = subscribeToPlanCrew("plan-1", () => {}, { poll });
    statusHandler?.("SUBSCRIBED");
    vi.advanceTimersByTime(30_000);
    expect(poll).toHaveBeenCalledOnce();
    unsubscribe();
  });
});
