// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

const PLAN = "11111111-1111-4111-8111-111111111111";
const INVITE = `https://pubmaxxing.com/i/${PLAN}#invite=tok`;
const auth = vi.hoisted(() => ({ user: { id: "host-account" } as { id: string } | null, handle: "karan" }));
const push = vi.hoisted(() => vi.fn());
const inbox = vi.hoisted(() => vi.fn());
const post = vi.hoisted(() => vi.fn());

vi.mock("@/components/auth/authContext", () => ({ useAuth: () => auth }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/lib/messagesInboxClient", () => ({ readMessagesInbox: inbox }));
vi.mock("@/lib/authedFetch", () => ({ authedActionFetch: post }));

import PlanChatSend, { usePlanChatSent } from "@/components/plan/PlanChatSend";
import { readPlanChatSent } from "@/lib/planChatSent";

function SentProbe() {
  return createElement("output", null, usePlanChatSent(PLAN) ?? "unsent");
}

afterEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

async function click(host: HTMLElement, name: string) {
  const button = [...host.querySelectorAll("button")].find((node) => node.textContent === name);
  expect(button, name).toBeDefined();
  await act(async () => button!.click());
}

it("sends the plan to the group chat the host picks, remembers it and opens that chat", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  inbox.mockResolvedValue({ status: 200, degraded: false, conversations: [
    { id: "chat-friday", kind: "group", title: "Friday lot", otherHandle: "sam", memberHandles: ["karan", "sam"] },
    { id: "dm-sam", kind: "direct", otherHandle: "sam" },
  ] });
  post.mockResolvedValue(Response.json({ message: { id: "m1" } }));
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    await act(async () => root.render(createElement("div", null, createElement(PlanChatSend, { planId: PLAN, inviteUrl: INVITE }), createElement(SentProbe))));
    expect(host.querySelector("output")?.textContent).toBe("unsent");
    await click(host, "Send to the group chat");
    // A group chat is offered. A direct thread is not.
    expect([...host.querySelectorAll("fieldset button")].map((node) => node.textContent)).toEqual(["Friday lot"]);
    await click(host, "Friday lot");

    const [address, init] = post.mock.calls[0]!;
    expect(address).toBe("/api/messages/chat-friday");
    expect(JSON.parse(init.body)).toMatchObject({ action: "send", handle: "karan", body: INVITE, planId: PLAN });
    expect(readPlanChatSent(localStorage, "host-account", PLAN)).toBe("chat-friday");
    expect(host.querySelector("output")?.textContent).toBe("chat-friday");
    expect(push).toHaveBeenCalledWith(`/messages/chat-friday?from=${encodeURIComponent(`/plan/${PLAN}`)}`);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it("keeps the plan unsent when the chat refuses it, and a retry reuses its message key", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  inbox.mockResolvedValueOnce({ status: 200, degraded: true, conversations: [] });
  inbox.mockResolvedValue({ status: 200, degraded: false, conversations: [
    { id: "chat-friday", kind: "group", title: "Friday lot", otherHandle: "sam", memberHandles: ["karan", "sam"] },
  ] });
  post.mockResolvedValue(new Response(null, { status: 403 }));
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    await act(async () => root.render(createElement(PlanChatSend, { planId: PLAN, inviteUrl: INVITE })));
    // A degraded inbox read is not an empty inbox: the host can ask again.
    await click(host, "Send to the group chat");
    expect(host.textContent).not.toContain("No group chats yet");
    await click(host, "Send to the group chat");
    await click(host, "Friday lot");
    await click(host, "Friday lot");
    const keys = post.mock.calls.map(([, init]) => JSON.parse(init.body).clientMessageId);
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
    expect(readPlanChatSent(localStorage, "host-account", PLAN)).toBeNull();
    expect(push).not.toHaveBeenCalled();
    expect(host.querySelector('[role="status"]')).not.toBeNull();
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
