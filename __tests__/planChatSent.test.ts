import { describe, expect, it } from "vitest";

import { safePlanReturnTo } from "@/lib/accountClaimReturnTo";
import { DEVICE_IDENTITY_LOCAL_KEYS } from "@/lib/deviceAccountIdentity";
import { PLAN_CHAT_SENT_KEY, planChatHref, readPlanChatSent, rememberPlanChatSent } from "@/lib/planChatSent";

const PLAN_A = "11111111-1111-4111-8111-111111111111";

function memoryStorage(): Pick<Storage, "getItem" | "setItem"> {
  const values = new Map<string, string>();
  return { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => void values.set(key, value) };
}

describe("a plan sent to a group chat", () => {
  it("belongs to one account, and the device sweep clears it", () => {
    const storage = memoryStorage();
    rememberPlanChatSent(storage, "host", PLAN_A, "chat-1");
    expect(readPlanChatSent(storage, "someone-else", PLAN_A)).toBeNull();
    expect(readPlanChatSent(storage, null, PLAN_A)).toBeNull();
    expect(DEVICE_IDENTITY_LOCAL_KEYS).toContain(PLAN_CHAT_SENT_KEY);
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
