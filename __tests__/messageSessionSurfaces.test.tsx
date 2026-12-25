// @vitest-environment jsdom

import { messageSnapshotKey, rememberMessageSnapshot } from "@/lib/messageReadSnapshots";
import { clearSurfaceCache } from "@/lib/surfaceDataCache";
import { act, createElement, type ReactElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const authState = vi.hoisted(() => ({
  current: {} as {
    user: { id: string } | null;
    handle: string | null;
    accountRevision: number;
  },
}));
const viewerState = vi.hoisted(() => ({
  current: {} as {
    phase: "unresolved" | "signed-in" | "signed-out";
    signedIn: boolean;
    signedOut: boolean;
    unresolved: boolean;
  },
}));
const routerState = vi.hoisted(() => ({ push: vi.fn() }));
const inboxEvents = vi.hoisted(() => ({
  signal: null as (() => void) | null,
  poll: null as (() => void) | null,
}));
const fetchState = vi.hoisted(() => ({
  pending: false,
  calls: 0,
  requests: [] as Array<{
    url: string;
    resolve: (response: Response) => void;
    reject: (error: Error) => void;
    signal?: AbortSignal;
  }>,
  response: null as (() => Response) | null,
}));

vi.mock("@/components/auth/AuthProvider", () => ({
  useAuth: () => authState.current,
}));
vi.mock("@/components/auth/useViewerSession", () => ({
  useViewerSession: () => viewerState.current,
}));
vi.mock("next/navigation", () => ({
  useRouter: () => routerState,
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/components/auth/SignInButton", () => ({
  default: () => createElement("button", { type: "button" }, "Continue with email"),
}));
vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: { href: string; children?: ReactNode }) =>
    createElement("a", { href, ...props }, children),
}));
vi.mock("@/lib/authedFetch", () => ({
  authedActionFetch: (input: string, init?: RequestInit) => {
    fetchState.calls += 1;
    if (fetchState.pending) {
      return new Promise<Response>((resolve, reject) => {
        fetchState.requests.push({ url: String(input), resolve, reject, signal: init?.signal ?? undefined });
      });
    }
    return Promise.resolve(
      fetchState.response?.() ?? Response.json({ conversations: [], messages: [] }),
    );
  },
}));
vi.mock("@/lib/messagesRealtime", () => ({
  subscribeToMessages: () => () => {},
  subscribeToInbox: (_handle: string, signal: () => void, options?: { poll?: () => void }) => {
    inboxEvents.signal = signal;
    inboxEvents.poll = options?.poll ?? null;
    return () => {
      inboxEvents.signal = null;
      inboxEvents.poll = null;
    };
  },
}));
vi.mock("@/components/messages/MessagesNewGroup", () => ({
  default: ({ open, onClose, onOpened }: {
    open?: boolean;
    onClose?: () => void;
    onOpened: (conversationId: string) => void;
  }) => open ? createElement("button", {
    type: "button",
    "data-testid": "complete-conversation-creation",
    onClick: () => {
      onClose?.();
      onOpened("group-hari-maisie");
    },
  }, "Complete conversation creation") : null,
}));
vi.mock("@/lib/analytics", () => ({ trackEvent: vi.fn() }));
vi.mock("@/lib/useDismissOnEscape", () => ({ useDismissOnEscape: vi.fn() }));
vi.mock("@/lib/useFocusTrap", () => ({ useFocusTrap: vi.fn() }));
vi.mock("@/components/profile/ProfileImageCropper", () => ({ default: () => null }));

import MessagesInboxClient from "@/app/messages/MessagesInboxClient";
import MessageThread from "@/components/messages/MessageThread";

import { invalidateMessagesInbox } from "@/lib/messagesInboxClient";

let host: HTMLDivElement;
let root: Root;

function signedOut(): void {
  authState.current = { user: null, handle: null, accountRevision: 0 };
  viewerState.current = {
    phase: "signed-out",
    signedIn: false,
    signedOut: true,
    unresolved: false,
  };
}

function signedIn(
  userId = "user-1",
  handle: string | null = "alice",
  accountRevision = 1,
): void {
  authState.current = { user: { id: userId }, handle, accountRevision };
  viewerState.current = {
    phase: "signed-in",
    signedIn: true,
    signedOut: false,
    unresolved: false,
  };
}

async function render(element: ReactElement): Promise<void> {
  await act(async () => {
    root.render(element);
    await Promise.resolve();
    await Promise.resolve();
  });
}

async function completeCreation(): Promise<void> {
  const opener = host.querySelector<HTMLButtonElement>('button[aria-label="New message"]');
  expect(opener?.disabled).toBe(false);
  await act(async () => opener!.click());
  const created = host.querySelector<HTMLButtonElement>('[data-testid="complete-conversation-creation"]');
  expect(created).not.toBeNull();
  await act(async () => created!.click());
  expect(routerState.push).toHaveBeenLastCalledWith("/messages/group-hari-maisie");
}

async function releaseFetch(
  response?: Response | Error,
  urlPart?: string,
  latest = false,
): Promise<void> {
  const candidates = fetchState.requests
    .map((request, index) => ({ request, index }))
    .filter(({ request }) => !urlPart || request.url.includes(urlPart));
  const candidate = latest
    ? candidates[candidates.length - 1]
    : candidates[0];
  if (!candidate) return;
  fetchState.requests.splice(candidate.index, 1);
  if (fetchState.requests.length === 0) fetchState.pending = false;
  await act(async () => {
    if (response instanceof Error) candidate.request.reject(response);
    else candidate.request.resolve(response ?? Response.json({ conversations: [], messages: [] }));
    await Promise.resolve();
    await Promise.resolve();
  });
}

beforeEach(() => {
  invalidateMessagesInbox();
  clearSurfaceCache();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  signedOut();
  routerState.push.mockClear();
  fetchState.pending = false;
  fetchState.calls = 0;
  fetchState.requests = [];
  fetchState.response = null;
  inboxEvents.signal = null;
  inboxEvents.poll = null;
  window.matchMedia = (() => ({
    matches: false,
    media: "",
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
  Element.prototype.scrollIntoView = () => {};
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  if (vi.isFakeTimers()) {
    vi.clearAllTimers();
    vi.useRealTimers();
  }
  while (fetchState.requests.length > 0) await releaseFetch();
  await act(async () => root.unmount());
  host.remove();
});

describe("message sign-in doors", () => {
  const createdGroup = {
    id: "group-hari-maisie",
    kind: "group",
    title: "Synthetic pub crew",
    memberHandles: ["alice", "hari", "maisie"],
    otherHandle: "hari",
    lastAt: "2026-10-01T19:00:00.000Z",
    lastFromMe: false,
    unread: 0,
  };

  it.each(["empty", "unauthorized", "unavailable", "thrown"])("keeps fresh group after stale initial %s response", async (stale) => {
    signedIn();
    fetchState.pending = true;
    await render(createElement(MessagesInboxClient, { activeConversationId: createdGroup.id }));
    expect(fetchState.requests).toHaveLength(1);
    expect(host.textContent).toContain("With you in a sec.");
    await completeCreation();
    expect(fetchState.requests).toHaveLength(2);
    await releaseFetch(Response.json({ conversations: [createdGroup] }), undefined, true);
    const link = () => host.querySelector(`a[href="/messages/${createdGroup.id}"]`);
    expect(link()?.textContent).toContain(createdGroup.title);
    expect(link()?.getAttribute("aria-current")).toBe("page");
    const oldResponse = stale === "thrown" ? new Error("network") : stale === "empty"
      ? Response.json({ conversations: [] })
      : new Response("stale failure", { status: stale === "unauthorized" ? 401 : 503 });
    const cancel = oldResponse instanceof Response ? vi.spyOn(oldResponse.body!, "cancel") : null;
    await releaseFetch(oldResponse);
    expect(link()?.textContent).toContain(createdGroup.title);
    expect(host.querySelector(".emptyState")).toBeNull();
    expect(host.textContent).not.toContain("Couldn’t");
    expect(host.textContent).not.toContain("Chat with friends.");
    expect(host.textContent).not.toContain("With you in a sec.");
    if (cancel) expect(cancel).toHaveBeenCalledOnce();
  });

  it("hides account A inbox content while account B is still loading", async () => {
    signedIn("account-a", "alice", 1);
    fetchState.response = () =>
      Response.json({
        conversations: [
          {
            id: "conversation-a",
            otherHandle: "bridget",
            lastBody: "Account A private note",
            lastAt: "2026-09-01T10:00:00.000Z",
            lastFromMe: false,
            unread: 0,
          },
        ],
      });
    await render(createElement(MessagesInboxClient));
    expect(host.textContent).toContain("Account A private note");

    fetchState.pending = true;
    signedIn("account-b", "bob", 2);
    await render(createElement(MessagesInboxClient));

    expect(host.textContent).not.toContain("Account A private note");
    expect(host.textContent).not.toContain("@bridget");
    expect(host.textContent).toContain("With you in a sec.");
    await releaseFetch(Response.json({ conversations: [] }));
  });

  it.each(["503", "rejected", "malformed", "degraded"])("never exposes A rows after B's %s completes", async outcome => {
    signedIn("account-a", "alice", 1);
    fetchState.response = () => Response.json({ conversations: [{ id: "a-private", otherHandle: "bridget", lastBody: "A private note", unread: 2 }] });
    await render(createElement(MessagesInboxClient));
    expect(host.textContent).toContain("A private note");
    fetchState.pending = true;
    signedIn("account-b", "bob", 2);
    await render(createElement(MessagesInboxClient));
    const response = outcome === "rejected" ? new Error("offline")
      : outcome === "503" ? Response.json({}, { status: 503 })
        : outcome === "malformed" ? Response.json({}) : Response.json({ conversations: [], status: "degraded" });
    await releaseFetch(response);
    expect(host.textContent).not.toContain("A private note");
    expect(host.textContent).not.toContain("@bridget");
    expect(host.textContent).not.toContain("No messages yet");
    expect(host.querySelector(".threadRetryBtn")).not.toBeNull();
  });

  it("retains only B's warm rows through failure and ignores a late A reply", async () => {
    signedIn("account-a", "alice", 1);
    fetchState.pending = true;
    await render(createElement(MessagesInboxClient));
    rememberMessageSnapshot(messageSnapshotKey("account-b", 2, "bob"), { conversations: [{ id: "b", otherHandle: "erin", lastBody: "B warm note" }], partial: false });
    signedIn("account-b", "bob", 2);
    await render(createElement(MessagesInboxClient));
    expect(host.textContent).toContain("B warm note");
    await releaseFetch(Response.json({}, { status: 503 }), "handle=bob");
    expect(host.textContent).toContain("B warm note");
    await releaseFetch(Response.json({ conversations: [{ id: "a", otherHandle: "bridget", lastBody: "A late private note" }] }), "handle=alice");
    expect(host.textContent).toContain("B warm note");
    expect(host.textContent).not.toContain("A late private note");
  });

  it("hides account A thread content while account B is still loading", async () => {
    signedIn("account-a", "alice", 1);
    fetchState.response = () =>
      Response.json({
        messages: [
          {
            id: "message-a",
            conversationId: "conversation-1",
            senderHandle: "bridget",
            body: "Account A private note",
            createdAt: "2026-09-01T10:00:00.000Z",
            read: false,
            flagged: false,
          },
        ],
      });
    await render(createElement(MessageThread, { conversationId: "conversation-1" }));
    expect(host.textContent).toContain("Account A private note");

    fetchState.pending = true;
    signedIn("account-b", "bob", 2);
    await render(createElement(MessageThread, { conversationId: "conversation-1" }));

    expect(host.textContent).not.toContain("Account A private note");
    expect(host.textContent).toContain("With you in a sec.");
    await releaseFetch(Response.json({ messages: [] }));
  });
});
