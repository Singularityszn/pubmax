import { describe, expect, it } from "vitest";

import { memoryStorage } from "@/__tests__/helpers/memoryStorage";
import { safePlanReturnTo } from "@/lib/accountClaimReturnTo";
import { DEVICE_IDENTITY_LOCAL_KEYS } from "@/lib/deviceAccountIdentity";
import { PLAN_CHAT_SENT_KEY, planChatHref, readPlanChatSent, rememberPlanChatSent } from "@/lib/planChatSent";

const PLAN_A = "11111111-1111-4111-8111-111111111111";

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
