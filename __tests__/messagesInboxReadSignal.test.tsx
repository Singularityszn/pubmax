// @vitest-environment jsdom

// The open thread's inbox row drops its unread pill the moment the thread is
// read. The nav badge already learned this from `announceMessagesRead`, so the
// row used to go on saying "1 unread" beside a nav that said none, on one
// screen, until the inbox was fetched again.

import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({
  current: { user: { id: "user-alice" }, handle: "alice", accountRevision: 1 },
}));
// Each inbox read waits until the test answers it, so a test can hold the first
// read open across a thread's read signal, the race a remounted inbox runs
// against the thread GET that marks the messages read.
const fetches = vi.hoisted(() => ({
  calls: 0,
  held: false,
  waiting: [] as Array<(erinUnread: number) => void>,
}));

vi.mock("@/components/auth/AuthProvider", () => ({ useAuth: () => auth.current }));
vi.mock("@/components/auth/useViewerSession", () => ({
  useViewerSession: () => ({
    phase: "signed-in",
    signedIn: true,
    signedOut: false,
    unresolved: false,
  }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: { href: string; children?: ReactNode }) =>
    createElement("a", { href, ...props }, children),
}));
vi.mock("@/components/messages/MessagesNewGroup", () => ({ default: () => null }));
vi.mock("@/lib/messagesRealtime", () => ({ subscribeToInbox: () => () => {} }));
vi.mock("@/lib/authedFetch", () => ({
  authedActionFetch: () => {
    fetches.calls += 1;
    const answer = (erinUnread: number) =>
      Response.json({
        conversations: [
          { id: "c-erin", kind: "direct", otherHandle: "erin", lastBody: "Pint?", unread: erinUnread },
          { id: "c-bob", kind: "direct", otherHandle: "bob", lastBody: "Later", unread: 2 },
        ],
      });
    if (!fetches.held) return Promise.resolve(answer(fetches.calls === 1 ? 1 : 0));
    return new Promise<Response>((resolve) => {
      fetches.waiting.push((erinUnread) => resolve(answer(erinUnread)));
    });
  },
}));

import MessagesInboxClient from "@/app/messages/MessagesInboxClient";
import { clearSurfaceCache } from "@/lib/surfaceDataCache";

import { invalidateMessagesInbox } from "@/lib/messagesInboxClient";

let host: HTMLDivElement;
let root: Root;

function pill(conversationId: string): string | null {
  const link = host.querySelector(`a[href="/messages/${conversationId}"]`);
  return link?.querySelector(".conversationUnread")?.getAttribute("aria-label") ?? null;
}

function mount(activeConversationId: string | null = "c-erin"): Promise<void> {
  return act(async () => {
    root.render(createElement(MessagesInboxClient, { activeConversationId: activeConversationId ?? undefined }));
  });
}

beforeEach(() => {
  invalidateMessagesInbox();
  clearSurfaceCache();
  auth.current = { user: { id: "user-alice" }, handle: "alice", accountRevision: 1 };
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  fetches.calls = 0;
  fetches.held = false;
  fetches.waiting = [];
  window.matchMedia = (() => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

describe("inbox row unread after a thread read", () => {
  it("does not show another account's cached inbox while its read is pending", async () => {
    await mount();
    expect(pill("c-erin")).toBe("1 unread");
    auth.current = { user: { id: "user-bob" }, handle: "bob", accountRevision: 2 };
    fetches.held = true;

    await mount();

    expect(host.querySelector('a[href="/messages/c-erin"]')).toBeNull();
  });
});
