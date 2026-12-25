// @vitest-environment jsdom

import { thread, outage, removableThread, threadBallot } from "@/__tests__/helpers/messageThreadResponses";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from "vitest";

const viewer = vi.hoisted(() => ({
  current: { user: { id: "account-a" } as { id: string } | null, handle: "alice" as string | null, accountRevision: 1 },
}));
const transport = vi.hoisted(() => ({
  realActions: false,
  reads: [] as Array<{ url: string; resolve: (response: Response) => void; reject: (error: Error) => void }>,
  writes: [] as Array<{ signal?: AbortSignal | null; body: unknown; resolve: (response: Response) => void; reject: (error: Error) => void }>,
}));
const realtime = vi.hoisted(() => ({
  poll: null as (() => void) | null,
  signal: null as (() => void) | null,
}));

vi.mock("@/components/auth/AuthProvider", () => ({ useAuth: () => viewer.current }));
vi.mock("@/components/auth/useViewerSession", () => ({
  useViewerSession: () => ({ phase: "signed-in", signedIn: true, signedOut: false, unresolved: false }),
}));
vi.mock("@/components/auth/SignInButton", () => ({ default: () => null }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: { href: string; children?: React.ReactNode }) =>
    createElement("a", { href, ...props }, children),
}));
vi.mock("@/lib/messagesRealtime", () => ({
  subscribeToMessages: (_id: string, signal: () => void, options?: { poll?: () => void }) => {
    realtime.poll = options?.poll ?? null;
    realtime.signal = signal;
    return () => {
      realtime.poll = null;
      realtime.signal = null;
    };
  },
}));
vi.mock("@/lib/analytics", () => ({ trackEvent: vi.fn() }));
vi.mock("@/lib/useDismissOnEscape", () => ({ useDismissOnEscape: vi.fn() }));
vi.mock("@/lib/useFocusTrap", () => ({ useFocusTrap: vi.fn() }));
vi.mock("@/components/profile/ProfileImageCropper", () => ({ default: () => null }));
vi.mock("@/components/messages/MessageAvatar", () => ({ default: () => null }));
vi.mock("@/components/messages/MessagePhoto", () => ({ default: () => null }));
vi.mock("@/components/messages/MessageVenueCard", () => ({ default: () => null }));
vi.mock("@/lib/authClient", () => ({ getAccessToken: async () => "thread-test-token" }));
vi.mock("@/lib/authedFetch", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/authedFetch")>();
  return {
    compositeActionSignal: actual.compositeActionSignal,
    authedActionFetch: (input: string, init: RequestInit, options?: { requiresIdentity: boolean }) => {
      if (transport.realActions) return actual.authedActionFetch(input, init, options);
      if (String(input).startsWith("/api/message-notifications")) {
        return Promise.resolve(Response.json({ enabled: false, preview: false, muted: false, registered: false }));
      }
      return new Promise<Response>((resolve, reject) => {
        if (init?.method === "POST") transport.writes.push({ signal: init.signal, body: typeof init.body === "string" ? JSON.parse(init.body) : null, resolve, reject });
        else transport.reads.push({ url: String(input), resolve, reject });
      });
    },
  };
});

import MessageThread from "@/components/messages/MessageThread";
import { clearSurfaceCache } from "@/lib/surfaceDataCache";

let host: HTMLDivElement;
let root: Root;
let scrollTo: ReturnType<typeof vi.fn>;

async function settle(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function render(conversationId = "conversation-a"): Promise<void> {
  await act(async () => root.render(createElement(MessageThread, { conversationId })));
  await settle();
}

/** Answer one pending read: the oldest by default, or one picked by its URL. */
async function answer(response: Response | Error, urlPart?: string): Promise<void> {
  const index = transport.reads.findIndex((read) => !urlPart || read.url.includes(urlPart));
  const [read] = transport.reads.splice(index, 1);
  if (!read) throw new Error(`No pending read${urlPart ? ` for ${urlPart}` : ""}`);
  await act(async () => {
    if (response instanceof Error) read.reject(response);
    else read.resolve(response);
  });
  await settle();
}

async function answerLatest(response: Response): Promise<void> {
  const read = transport.reads.pop();
  if (!read) throw new Error("No pending read");
  await act(async () => read.resolve(response));
  await settle();
}

async function poll(response?: Response | Error, urlPart?: string): Promise<void> {
  await act(async () => realtime.poll?.());
  await settle();
  if (response) await answer(response, urlPart);
}

function retryPanel(): HTMLElement | null {
  return host.querySelector<HTMLElement>(".threadFailure");
}

beforeEach(() => {
  clearSurfaceCache();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  viewer.current = { user: { id: "account-a" }, handle: "alice", accountRevision: 1 };
  transport.reads = [];
  transport.writes = [];
  transport.realActions = false;
  realtime.poll = null;
  realtime.signal = null;
  window.localStorage.setItem("pubmax_handle", "alice");
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }),
  });
  Object.defineProperty(Element.prototype, "scrollIntoView", { configurable: true, value: () => {} });
  // A phone page taller than its viewport, so a scroll to the foot is a real move.
  Object.defineProperty(document.documentElement, "scrollHeight", { configurable: true, get: () => 976 });
  Object.defineProperty(window, "innerHeight", { configurable: true, value: 844 });
  scrollTo = vi.fn();
  Object.defineProperty(window, "scrollTo", { configurable: true, value: scrollTo });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

it.each(["cold", "retry"])("keeps the header and inbox exit during a %s read", async mode => {
  await render();
  if (mode === "retry") {
    await answer(outage());
    await click(".threadRetryBtn");
  }
  expect(host.querySelector(".threadHeader")).not.toBeNull();
  expect(host.querySelector('a[aria-label="Back to inbox"]')?.getAttribute("href")).toBe("/messages");
  expect(host.querySelector(".threadWith")).not.toBeNull();
  expect(host.querySelector(".composerInput")).toBeNull();
  expect(host.querySelector('[aria-label="Chat options"]')).toBeNull();
  await answer(thread("Loaded history"));
  expect(host.querySelectorAll(".threadHeader")).toHaveLength(1);
  expect(host.querySelector(".messageBubble")?.textContent).toContain("Loaded history");
  expect(host.querySelector(".composerInput")).not.toBeNull();
});

it.each(["leave", "late GET", "same ballot", "late success", "late failure", "changed tally"])("protects a pending vote during %s", async race => {
  const { history, ballot } = await threadBallot();
  const tally = () => [...host.querySelectorAll(".messagePollOptionCount")].map(node => node.textContent);
  await render();
  await answer(history(2));
  await poll(history(1));
  expect(tally()).toEqual(["1", "1"]);
  await click(".messagePollOptions li:last-child button");
  expect(host.querySelector(".messagePoll [role=status]")?.textContent).toContain("Sending");
  expect(tally()).toEqual(["1", "1"]);
  if (race === "leave") {
    await act(async () => root.render(null));
    expect(transport.writes[0]?.signal?.aborted).toBe(false);
    await render();
    await answer(history(1));
    await click(".messagePollOptions li:first-child button");
    expect(transport.writes[0]?.signal?.aborted).toBe(true);
    expect(transport.writes[1]?.body).toMatchObject({ optionIndex: 0 });
    await act(async () => transport.writes.shift()!.resolve(Response.json({ poll: ballot(0, 1) })));
    expect(host.querySelector(".messagePoll [aria-busy=true]")?.textContent).toContain("Ship");
    await act(async () => transport.writes.shift()!.resolve(outage()));
    expect(host.querySelector(".messagePoll [role=alert]")?.textContent).toContain("confirm");
    return;
  }
  await act(async () => transport.writes.shift()!.resolve(outage()));
  expect(host.querySelector(".messagePoll [aria-pressed=true]")?.textContent).toContain("Ship");
  expect(host.querySelector(".messagePoll [role=alert]")?.textContent).toContain("confirm");
  await poll(history(1, 1));
  expect(host.querySelector(".messagePoll [role=alert]")).toBeNull();
  await poll(history(1));
  expect(host.querySelector(".messagePoll [role=alert]")).toBeNull();
  await click(".messagePollOptions li:last-child button");
  await poll();
  const settleVote = (reply: Response) => act(async () => transport.writes.shift()!.resolve(reply));
  const old = Response.json({ poll: ballot(0, 1) });
  if (race === "late success" || race === "late failure") {
    await answer(history(1, 1));
    expect(host.querySelector(".messagePoll [aria-busy=true]")).toBeNull();
    await click(".messagePollOptions li:first-child button");
    await settleVote(race === "late success" ? old : outage());
    expect(host.querySelector(".messagePoll [aria-busy=true]")?.textContent).toContain("Ship");
    expect(host.querySelector(".messagePoll [role=alert]")).toBeNull();
    expect(transport.reads).toHaveLength(0);
    expect(tally()).toEqual(["1", "1"]);
    await settleVote(Response.json({ poll: ballot(2, 0) }));
  } else {
    if (race !== "late GET") await answer(history(race === "changed tally" ? 2 : 1));
    await settleVote(old);
    if (race === "late GET") await answer(history(1));
  }
  await answer(outage());
  const ship = race !== "late GET" && race !== "same ballot";
  expect(tally()).toEqual(ship ? ["2", "0"] : ["0", "2"]);
  expect(host.querySelector(".messagePoll [aria-pressed=true]")?.textContent).toContain(ship ? "Ship" : "Crown");
});

it("keeps a confirmed send when an older poll answers afterward", async () => {
  await render();
  await answer(thread("Earlier history"));
  await poll();
  const input = host.querySelector<HTMLTextAreaElement>(".composerInput")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, "A confirmed message");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await click(".composerSend");
  const message = { id: "stored-send", conversationId: "conversation-a", senderHandle: "alice", body: "A confirmed message", createdAt: "2026-10-04T12:01:00Z", read: false, flagged: false };
  await act(async () => transport.writes.shift()!.resolve(Response.json({ message })));
  expect(host.textContent).toContain("A confirmed message");
  await answer(thread("Earlier history"));
  expect(host.textContent).toContain("A confirmed message");
  expect(host.textContent).toContain("Earlier history");
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  delete (document.documentElement as { scrollHeight?: number }).scrollHeight;
});

it("keeps a loaded thread when a slow failing poll lands", async () => {
  await render();
  await answer(thread("Meet at seven"));
  await poll();
  await poll(outage());
  expect(host.textContent).toContain("Meet at seven");
  expect(retryPanel()).toBeNull();
});

it("never draws a delayed read from the previous account", async () => {
  await render();
  await poll();
  viewer.current = { user: { id: "account-b" }, handle: "bob", accountRevision: 2 };
  window.localStorage.setItem("pubmax_handle", "bob");
  await render();

  // Both of account A's reads answer late; neither may reach account B's screen.
  await answer(thread("Account A private note"), "handle=alice");
  await answer(outage(), "handle=alice");
  expect(host.textContent).not.toContain("Account A private note");
  expect(retryPanel()).toBeNull();
  expect(host.textContent).toContain("With you in a sec.");

  await answer(thread("Account B note"), "handle=bob");
  expect(host.textContent).toContain("Account B note");
  expect(host.textContent).not.toContain("Account A private note");
});

it("never draws a delayed read from the previous conversation, even on the way back", async () => {
  await render("conversation-a");
  await poll();
  await render("conversation-b");
  await render("conversation-a");

  // Every read sent before the switch answers first. None of them may land.
  await answer(thread("Old A"), "conversation-a");
  await answer(outage(), "conversation-a");
  await answer(thread("B content", "conversation-b"), "conversation-b");
  expect(host.textContent).toContain("With you in a sec.");
  expect(retryPanel()).toBeNull();

  await answer(thread("Fresh A"), "conversation-a");
  expect(host.textContent).toContain("Fresh A");
  expect(host.textContent).not.toContain("Old A");
  expect(host.textContent).not.toContain("B content");
});

async function click(selector: string, scope: ParentNode = host): Promise<void> {
  const button = scope.querySelector<HTMLButtonElement>(selector);
  if (!button) throw new Error(`Missing control: ${selector}`);
  await act(async () => button.click());
}

async function requestRemoval(kind: "unsend" | "delete" | "leave"): Promise<void> {
  if (kind === "unsend") {
    await click(".messageBubble");
    await click(".messageUnsendBtn");
  } else {
    await click('[aria-label="Chat options"]');
    const item = [...host.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')]
      .find((button) => button.textContent?.includes(kind === "delete" ? "Delete chat" : "Leave group"));
    if (!item) throw new Error("Missing removal menu item");
    await act(async () => item.click());
  }
  await confirmRemoval();
}

async function confirmRemoval(): Promise<void> {
  const dialog = document.querySelector('[role="alertdialog"]');
  if (!dialog) throw new Error("Missing confirmation");
  const confirm = [...dialog.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent !== "Cancel");
  if (!confirm) throw new Error("Missing confirm action");
  await act(async () => confirm.click());
}

it.each(["success", "failed", "account-switch"] as const)("loads older history before deleting a capped snapshot (%s)", async outcome => {
  const recent = { id: "recent", conversationId: "conversation-a", senderHandle: "bridget", body: "Recent message", createdAt: "2026-10-04T12:00:00Z", visibilitySequence: "201", read: true, flagged: false };
  const older = { ...recent, id: "older", body: "Previously unseen history", visibilitySequence: "1" };
  await render();
  await answer(Response.json({ messages: [recent], hasOlderMessages: true }));
  await requestRemoval("delete");
  expect(transport.writes).toHaveLength(0);
  expect(transport.reads.some(read => read.url.includes("beforeSequence=201"))).toBe(true);
  if (outcome === "account-switch") {
    viewer.current = { user: { id: "account-b" }, handle: "carol", accountRevision: 2 };
    await render();
  }
  await answer(outcome === "failed" ? outage() : Response.json({ messages: [older], hasOlderMessages: false }), "beforeSequence=");
  if (outcome !== "success") {
    expect(transport.writes).toHaveLength(0);
    expect(host.textContent).not.toContain(older.body);
    if (outcome === "failed") expect(document.querySelector('[role="alertdialog"] [role="alert"]')?.textContent).toBe("Couldn't load the full chat. Refresh it and try again.");
    return;
  }
  expect(host.textContent).toContain(older.body);
  expect(transport.writes[0]?.body).toMatchObject({ action: "delete", throughMessageId: "recent" });
  await act(async () => transport.writes.shift()!.resolve(Response.json({ deleted: true })));
});

it("deletes a paged chat through the authenticated transport after rendering older history", async () => {
  const recent = { id: "recent", conversationId: "conversation-a", senderHandle: "bridget", body: "Recent message", createdAt: "2026-10-04T12:00:00Z", visibilitySequence: "201", read: true, flagged: false };
  const older = { ...recent, id: "older", body: "Previously unseen history", visibilitySequence: "1" };
  await render();
  await answer(Response.json({ messages: [recent], hasOlderMessages: true }));
  const actual = await vi.importActual<typeof import("@/lib/authedFetch")>("@/lib/authedFetch");
  actual.publishAuthActionState({ status: "signed-in", identityResolved: true });
  transport.realActions = true;
  const network = vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => new Promise<Response>((resolve, reject) => {
    if (init?.method === "POST") transport.writes.push({ body: JSON.parse(String(init.body)), resolve, reject });
    else transport.reads.push({ url: String(input), resolve, reject });
  }));
  onTestFinished(() => {
    network.mockRestore();
    actual.publishAuthActionState({ status: "signed-out", identityResolved: true });
  });
  await requestRemoval("delete");
  await answer(Response.json({ messages: [older], hasOlderMessages: false }), "beforeSequence=");
  expect(host.textContent).toContain(older.body);
  await act(async () => transport.writes.shift()!.resolve(Response.json({ deleted: true })));
  expect(host.textContent).toContain("Chat deleted.");
});

it.each(["pending", "failed", "remounted"] as const)("waits for a complete thread read after a sparse send (%s)", async mode => {
  const seen = { id: "seen-10", conversationId: "conversation-a", senderHandle: "bridget", body: "Already seen", createdAt: "2026-10-04T12:00:00Z", visibilitySequence: "10", read: true, flagged: false };
  const unseen = { ...seen, id: "unseen-11", body: "Incoming before the send", visibilitySequence: "11" };
  const sent = { ...seen, id: "sent-12", senderHandle: "alice", body: "My reply", visibilitySequence: "12" };
  await render();
  await answer(Response.json({ hasOlderMessages: false, messages: [seen] }));
  await poll();
  const input = host.querySelector<HTMLTextAreaElement>(".composerInput")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, sent.body);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await click(".composerSend");
  await act(async () => transport.writes.shift()!.resolve(Response.json({ message: sent })));
  await answer(Response.json({ hasOlderMessages: false, messages: [seen] }));
  expect(host.textContent).toContain(sent.body);
  expect(host.textContent).not.toContain(unseen.body);
  if (mode === "failed") await answer(outage());
  if (mode === "remounted") {
    await act(async () => root.unmount());
    root = createRoot(host);
    await render();
    expect(host.textContent).toContain(sent.body);
  }
  await requestRemoval("delete");
  expect(transport.writes).toHaveLength(0);
  if (mode !== "pending") await poll();
  await answerLatest(Response.json({ hasOlderMessages: false, messages: [seen, unseen, sent] }));
  expect(host.textContent).toContain(unseen.body);
  await confirmRemoval();
  expect(transport.writes[0]?.body).toMatchObject({ action: "delete", throughMessageId: "sent-12" });
  await act(async () => transport.writes.shift()!.resolve(Response.json({ deleted: true })));
  expect(host.textContent).toContain("Chat deleted");
});

it.each(["unsend", "delete", "leave"] as const)("ignores a pre-%s read after the removal succeeds", async (kind) => {
  await render();
  await answer(removableThread());
  await poll();
  await requestRemoval(kind);
  await act(async () => transport.writes.shift()!.resolve(Response.json({ ok: true })));
  await answer(removableThread());
  expect(host.textContent).not.toContain("Take this back");
  expect(host.textContent).toContain(kind === "unsend" ? "Message unsent" : kind === "delete" ? "Chat deleted" : "You've left");
});
