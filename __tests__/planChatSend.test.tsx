// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

const PLAN = "11111111-1111-4111-8111-111111111111";
const PREVIOUS_PLAN = "22222222-2222-4222-8222-222222222222";
const INVITE = `https://pubmaxxing.com/i/${PLAN}#invite=tok`;
const ROTATED_INVITE = `https://pubmaxxing.com/i/${PLAN}#invite=rotated`;
const auth = vi.hoisted(() => ({
  user: { id: "host-account" } as { id: string } | null,
  handle: "karan" as string | null,
  accountRevision: 1,
  identityResolved: true,
  identityUnavailable: false,
}));
const push = vi.hoisted(() => vi.fn());
const inbox = vi.hoisted(() => vi.fn());
const post = vi.hoisted(() => vi.fn());

vi.mock("@/components/auth/authContext", () => ({ useAuth: () => auth }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/lib/messagesInboxClient", () => ({ readMessagesInbox: inbox }));
vi.mock("@/lib/authedFetch", () => ({ authedActionFetch: post }));

import PlanChatSend, { usePlanChatSent } from "@/components/plan/PlanChatSend";
import PlanInvitationChats from "@/components/plan/PlanInvitationChats";
import { readPlanChatSent, rememberPlanChatSent } from "@/lib/planChatSent";
import * as safeStorage from "@/lib/safeStorage";

function SentProbe() {
  return createElement("output", null, usePlanChatSent(PLAN) ?? "unsent");
}

it("keeps the invitation panel open as identity resolves and clears chats on sign-out", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  auth.identityResolved = false;
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const render = () => act(async () => root.render(createElement(PlanInvitationChats, { planId: PLAN })));
  try {
    await render();
    const panel = host.querySelector("details")!;
    await act(async () => {
      const toggled = new Promise(resolve => panel.addEventListener("toggle", resolve, { once: true }));
      panel.open = true;
      await toggled;
    });
    expect(post).not.toHaveBeenCalled();
    post.mockResolvedValue(Response.json({ chats: [{ id: "friday", title: "Friday regulars" }] }));
    auth.identityResolved = true;
    await render();
    expect(host.querySelector("details")?.open).toBe(true);
    expect(host.querySelector("a")?.textContent).toBe("Open Friday regulars");
    auth.user = null;
    await render();
    expect(host.querySelector("a")).toBeNull();
    expect(host.textContent).not.toContain("Friday regulars");
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

afterEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  auth.user = { id: "host-account" };
  auth.handle = "karan";
  auth.accountRevision = 1;
  auth.identityResolved = true;
  auth.identityUnavailable = false;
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
    expect(host.textContent).not.toContain("Send to the group chat");
    expect(push).toHaveBeenCalledWith(`/messages/chat-friday?from=${encodeURIComponent(`/plan/${PLAN}`)}`);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it("checks every current chat for the card before sending the same Plan to another group", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  rememberPlanChatSent(localStorage, "host-account", PLAN, "saturday");
  inbox.mockResolvedValue({ status: 200, degraded: false, conversations: ["friday", "saturday", "sunday"].map(id => ({
    id, kind: "group", title: id, memberHandles: ["karan", "sam"],
  })) });
  post.mockResolvedValueOnce(Response.json({ chats: [{ id: "friday" }, { id: "saturday" }] }));
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    await act(async () => root.render(createElement(PlanChatSend, { planId: PLAN, inviteUrl: INVITE })));
    await click(host, "Send to another group");
    expect([...host.querySelectorAll("fieldset button")].map(button => button.textContent)).toEqual(["sunday"]);
    expect(post).toHaveBeenCalledOnce();
    expect(post.mock.calls[0]?.[0]).toBe(`/api/messages?handle=karan&planId=${PLAN}`);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it("does not expose group sharing to a guest without an account identity", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  auth.user = null;
  auth.handle = null;
  auth.identityResolved = false;
  inbox.mockResolvedValue({ status: 200, degraded: false, conversations: [] });
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    await act(async () => root.render(createElement(PlanChatSend, { planId: PLAN, inviteUrl: INVITE })));

    expect(host.querySelector("button")).toBeNull();
    expect(inbox).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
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
    expect(host.textContent).not.toContain("No group chats available");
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

it("offers the most recent group from another plan as a separate explicit send", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  rememberPlanChatSent(localStorage, "host-account", PREVIOUS_PLAN, "chat-friday");
  inbox.mockResolvedValue({ status: 200, degraded: false, conversations: [
    { id: "chat-friday", kind: "group", title: "Friday lot", otherHandle: "sam", memberHandles: ["karan", "sam"] },
    { id: "chat-saturday", kind: "group", title: "Saturday lot", otherHandle: "lee", memberHandles: ["karan", "lee"] },
    { id: "dm-sam", kind: "direct", otherHandle: "sam" },
  ] });
  post.mockResolvedValue(Response.json({ message: { id: "m2" } }));
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    await act(async () => root.render(createElement(PlanChatSend, { planId: PLAN, inviteUrl: INVITE })));
    await click(host, "Send to the group chat");

    const choices = [...host.querySelectorAll("fieldset button")].map((node) => node.textContent);
    expect(choices).toEqual(["Send to Friday lot again", "Saturday lot"]);
    expect(host.querySelector('button[aria-label="Send to Friday lot again. Last used for another Plan."]')).not.toBeNull();
    expect(post).not.toHaveBeenCalled();

    await click(host, "Send to Friday lot again");
    const [, init] = post.mock.calls[0]!;
    expect(JSON.parse(init.body)).toMatchObject({ action: "send", body: INVITE, planId: PLAN });
    expect(readPlanChatSent(localStorage, "host-account", PLAN)).toBe("chat-friday");
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it("does not offer a previous group after the current inbox says the host left it", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  rememberPlanChatSent(localStorage, "host-account", PREVIOUS_PLAN, "chat-departed");
  inbox.mockResolvedValue({ status: 200, degraded: false, conversations: [
    { id: "chat-departed", kind: "group", title: "Past group", otherHandle: "sam", memberHandles: ["sam", "lee"] },
    { id: "chat-empty", kind: "group", title: "Only me", otherHandle: "", memberHandles: ["karan"] },
    { id: "chat-closed", kind: "group", title: "Old group", otherHandle: "x00000000000000000000", memberHandles: ["karan", "x00000000000000000000"] },
    { id: "chat-saturday", kind: "group", title: "Saturday lot", otherHandle: "lee", memberHandles: ["karan", "lee"] },
  ] });
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    await act(async () => root.render(createElement(PlanChatSend, { planId: PLAN, inviteUrl: INVITE })));
    await click(host, "Send to the group chat");

    expect([...host.querySelectorAll("fieldset button")].map((node) => node.textContent)).toEqual(["Saturday lot"]);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it("does not reuse a saved group when browser storage is unavailable", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  rememberPlanChatSent(localStorage, "host-account", PREVIOUS_PLAN, "chat-friday");
  vi.spyOn(safeStorage, "safeLocalStorage").mockReturnValue(null);
  inbox.mockResolvedValue({ status: 200, degraded: false, conversations: [
    { id: "chat-friday", kind: "group", title: "Friday lot", otherHandle: "sam", memberHandles: ["karan", "sam"] },
  ] });
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    await act(async () => root.render(createElement(PlanChatSend, { planId: PLAN, inviteUrl: INVITE })));
    await click(host, "Send to the group chat");

    expect([...host.querySelectorAll("fieldset button")].map((node) => node.textContent)).toEqual(["Friday lot"]);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it("drops an open group choice when the invite token changes", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  inbox.mockResolvedValue({ status: 200, degraded: false, conversations: [
    { id: "chat-friday", kind: "group", title: "Friday lot", otherHandle: "sam", memberHandles: ["karan", "sam"] },
  ] });
  post.mockResolvedValue(Response.json({ message: { id: "m3" } }));
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    await act(async () => root.render(createElement(PlanChatSend, { planId: PLAN, inviteUrl: INVITE })));
    await click(host, "Send to the group chat");
    expect(host.textContent).toContain("Friday lot");

    await act(async () => root.render(createElement(PlanChatSend, { planId: PLAN, inviteUrl: ROTATED_INVITE })));
    expect(host.textContent).not.toContain("Friday lot");
    expect(host.querySelector("button")?.textContent).toBe("Send to the group chat");
    await click(host, "Send to the group chat");
    await click(host, "Friday lot");
    expect(JSON.parse(post.mock.calls[0]![1].body)).toMatchObject({ body: ROTATED_INVITE, planId: PLAN });
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it("does not show an inbox response after the account identity changes", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  let resolveInbox!: (value: { status: number; degraded: boolean; conversations: { id: string; kind: "group"; title: string; otherHandle: string; memberHandles: string[] }[] }) => void;
  inbox.mockReturnValueOnce(new Promise((resolve) => { resolveInbox = resolve; }));
  inbox.mockResolvedValue({ status: 200, degraded: false, conversations: [
    { id: "chat-new", kind: "group", title: "New group", otherHandle: "lee", memberHandles: ["newhandle", "lee"] },
  ] });
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    await act(async () => root.render(createElement(PlanChatSend, { planId: PLAN, inviteUrl: INVITE })));
    await act(async () => {
      host.querySelector("button")!.click();
      await Promise.resolve();
    });
    auth.user = { id: "new-account" };
    auth.handle = "newhandle";
    auth.accountRevision = 2;
    await act(async () => root.render(createElement(PlanChatSend, { planId: PLAN, inviteUrl: INVITE })));
    await act(async () => resolveInbox({ status: 200, degraded: false, conversations: [
      { id: "chat-friday", kind: "group", title: "Friday lot", otherHandle: "sam", memberHandles: ["karan", "sam"] },
    ] }));

    expect(host.textContent).not.toContain("Friday lot");
    await click(host, "Send to the group chat");
    expect([...host.querySelectorAll("fieldset button")].map((node) => node.textContent)).toEqual(["New group"]);
    expect(inbox).toHaveBeenLastCalledWith("new-account", "newhandle", expect.any(AbortSignal));
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it("checks two verified dates only with consent, and drops the result when chat access ends", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const analytics = await import("@/lib/analytics");
  const decision = vi.spyOn(analytics, "analyticsConsentDecision").mockReturnValue("denied");
  vi.spyOn(analytics, "analyticsCollectionAllowed").mockReturnValue(true);
  const { default: GroupNightHistory } = await import("@/components/plan/GroupNightHistory");
  const seat = await import("@/lib/planSessionCapability");
  const read = vi.spyOn(seat, "fetchPlanSeat").mockImplementation(async url => {
    const id = url.includes(PREVIOUS_PLAN) ? PREVIOUS_PLAN : PLAN;
    const startTime = id === PLAN ? "2027-01-09T19:00:00Z" : "2027-01-02T19:00:00Z";
    return url.endsWith("/complete")
      ? Response.json({ completion: { planId: id, qualifyingArrival: { actionId: "visit" } } })
      : Response.json({ plan: { id, status: "completed", startTime, outcome: "route", routeReadyAt: startTime }, crew: [{}, {}], stops: [{}] });
  });
  post.mockImplementation(async () => Response.json({ chats: [{ id: "friday" }] }));
  for (const id of [PREVIOUS_PLAN, PLAN]) rememberPlanChatSent(localStorage, "host-account", id, "friday");
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const render = () => act(async () => root.render(createElement(GroupNightHistory, { planId: PLAN })));
  try {
    await render();
    expect(host.textContent).not.toContain("Count repeat nights");
    expect(post).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
    decision.mockReturnValue("granted");
    await render();
    await click(host, "Count repeat nights");
    expect(host.textContent).toContain("Completed group dates: 2. Consecutive week pairs: 1.");
    post.mockImplementationOnce(async () => Response.json({ chats: [] }));
    await click(host, "Count repeat nights");
    expect(host.textContent).toContain("can’t verify");
    expect(host.textContent).not.toContain("Completed group dates");
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
