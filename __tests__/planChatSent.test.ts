import { describe, expect, it } from "vitest";

import { safePlanReturnTo } from "@/lib/accountClaimReturnTo";
import { DEVICE_IDENTITY_LOCAL_KEYS } from "@/lib/deviceAccountIdentity";
import { PLAN_CHAT_SENT_KEY, planChatHref, readLastPlanChatSent, readPlanChatSent, rememberPlanChatSent } from "@/lib/planChatSent";

const PLAN_A = "11111111-1111-4111-8111-111111111111";
const PLAN_B = "22222222-2222-4222-8222-222222222222";

function memoryStorage(): Pick<Storage, "getItem" | "setItem"> {
  const values = new Map<string, string>();
  return { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => void values.set(key, value) };
}

describe("a plan sent to a group chat", () => {
  it("stays sent for its host, per plan, until a newer send replaces it", () => {
    const storage = memoryStorage();
    expect(readPlanChatSent(storage, "host", PLAN_A)).toBeNull();
    rememberPlanChatSent(storage, "host", PLAN_A, "chat-1");
    rememberPlanChatSent(storage, "host", PLAN_B, "chat-2");
    expect(readPlanChatSent(storage, "host", PLAN_A)).toBe("chat-1");
    expect(readPlanChatSent(storage, "host", PLAN_B)).toBe("chat-2");
    rememberPlanChatSent(storage, "host", PLAN_A, "chat-3");
    expect(readPlanChatSent(storage, "host", PLAN_A)).toBe("chat-3");
  });

  it("belongs to one account, and the device sweep clears it", () => {
    const storage = memoryStorage();
    rememberPlanChatSent(storage, "host", PLAN_A, "chat-1");
    expect(readPlanChatSent(storage, "someone-else", PLAN_A)).toBeNull();
    expect(readPlanChatSent(storage, null, PLAN_A)).toBeNull();
    expect(DEVICE_IDENTITY_LOCAL_KEYS).toContain(PLAN_CHAT_SENT_KEY);
  });

  it("returns the newest saved group from a different plan", () => {
    const storage = memoryStorage();
    rememberPlanChatSent(storage, "host", PLAN_A, "chat-1");
    rememberPlanChatSent(storage, "host", PLAN_B, "chat-2");

    expect(readLastPlanChatSent(storage, "host", PLAN_A)).toEqual({ planId: PLAN_B, conversationId: "chat-2" });
    expect(readLastPlanChatSent(storage, "host", PLAN_B)).toEqual({ planId: PLAN_A, conversationId: "chat-1" });
    expect(readLastPlanChatSent(storage, "host", "33333333-3333-4333-8333-333333333333"))
      .toEqual({ planId: PLAN_B, conversationId: "chat-2" });
    expect(readLastPlanChatSent(storage, null, PLAN_A)).toBeNull();
  });

  it("ignores a damaged or forged record", () => {
    const storage = memoryStorage();
    storage.setItem(PLAN_CHAT_SENT_KEY, "{not json");
    expect(readPlanChatSent(storage, "host", PLAN_A)).toBeNull();
    storage.setItem(PLAN_CHAT_SENT_KEY, JSON.stringify({ ownerId: "host", sent: [[PLAN_A, "../../evil"], ["nope", "chat-1"]] }));
    expect(readPlanChatSent(storage, "host", PLAN_A)).toBeNull();
    rememberPlanChatSent(storage, "host", PLAN_A, "chat/../x");
    expect(readPlanChatSent(storage, "host", PLAN_A)).toBeNull();
  });

  it("opens the chat with the plan as the way back, and nothing else is a way back", () => {
    const href = planChatHref("chat-1", PLAN_A);
    const from = new URL(href, "https://pubmaxxing.com").searchParams.get("from");
    expect(href.startsWith("/messages/chat-1?")).toBe(true);
    expect(safePlanReturnTo(from)).toBe(`/plan/${PLAN_A}`);
    expect(safePlanReturnTo("https://evil.example/plan/x")).toBeNull();
    expect(safePlanReturnTo("//evil.example")).toBeNull();
  });
});
