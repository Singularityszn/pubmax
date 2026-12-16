// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  auth: { user: { id: "user-ken" } as { id: string } | null, handle: "ken", accountRevision: 1 },
  fetch: vi.fn<(url: string, init: RequestInit) => Promise<Response>>(),
}));
vi.mock("next/link", () => ({
  useLinkStatus: () => ({ pending: false }),
  default: ({ href, children, prefetch, ...props }: { href: string; children?: React.ReactNode; prefetch?: boolean }) => {
    void prefetch;
    return createElement("a", { href, ...props }, children);
  },
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/messages", useRouter: () => ({ prefetch: vi.fn() }) }));
vi.mock("@/components/auth/AuthProvider", () => ({ useAuth: () => ({ ...state.auth, identityResolved: true }) }));
vi.mock("@/components/auth/useViewerSession", () => ({
  useViewerSession: () => ({ signedIn: Boolean(state.auth.user), unresolved: false }),
}));
vi.mock("@/components/nav/SiteNav", () => ({ default: () => createElement(NotificationBell) }));
vi.mock("@/components/profile/NextBadgeChips", () => ({ default: () => null }));
vi.mock("@/lib/useSocialFriendsLaunch", () => ({ useSocialFriendsLaunch: () => true }));
vi.mock("@/lib/authedFetch", async (importOriginal) => ({ ...await importOriginal<typeof import("@/lib/authedFetch")>(), authedActionFetch: (url: string, init: RequestInit) => state.fetch(url, init) }));

import { invalidateMessagesInbox } from "@/lib/messagesInboxClient";
import MessagesLink from "@/components/nav/MessagesLink";
import NotificationBell from "@/components/nav/NotificationBell";
import ActivityClient from "@/app/activity/ActivityClient";

let root: Root;
let host: HTMLDivElement;
function visibility(value: DocumentVisibilityState) {
  Object.defineProperty(document, "visibilityState", { configurable: true, value });
  document.dispatchEvent(new Event("visibilitychange"));
}
async function mount(component: typeof MessagesLink) {
  await act(async () => root.render(createElement(component)));
  await act(async () => { await Promise.resolve(); });
}
beforeEach(() => {
  invalidateMessagesInbox();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  state.auth = { user: { id: "user-ken" }, handle: "ken", accountRevision: 1 };
  state.fetch.mockReset().mockImplementation(async () => Response.json({ unread: 1, conversations: [{ unread: 1 }] }));
  visibility("visible");
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe.each([["messages", MessagesLink], ["activity", NotificationBell]] as const)("%s badge requests", (_name, component) => {
  it("stops hidden polls and refreshes once when the page becomes visible", async () => {
    await mount(component);
    const initial = state.fetch.mock.calls.length;
    await act(async () => {
      visibility("hidden");
      await vi.advanceTimersByTimeAsync(180_000);
      window.dispatchEvent(new Event("focus"));
    });
    expect(state.fetch).toHaveBeenCalledTimes(initial);
    await act(async () => {
      visibility("visible");
      window.dispatchEvent(new Event("focus"));
    });
    expect(state.fetch).toHaveBeenCalledTimes(initial + 1);
  });

  it("coalesces focus and timer refreshes while a read is still pending", async () => {
    let finish: ((response: Response) => void) | undefined;
    state.fetch.mockImplementation(() => new Promise<Response>((resolve) => { finish = resolve; }));
    await mount(component);
    const initial = state.fetch.mock.calls.length;
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
      window.dispatchEvent(new Event("focus"));
      await vi.advanceTimersByTimeAsync(_name === "messages" ? 2_999 : 60_000);
    });
    expect(state.fetch).toHaveBeenCalledTimes(initial);
    await act(async () => { finish?.(Response.json({ unread: 3, conversations: [{ unread: 3 }] })); });
    expect(host.querySelector("a")?.getAttribute("aria-label")).toContain("3 unread");
  });

  it("does not request a badge for a signed-out or initially hidden page", async () => {
    state.auth.user = null;
    await mount(component);
    expect(state.fetch).not.toHaveBeenCalled();
    expect(host.querySelector("a")).toBeNull();
    state.auth = { user: { id: "user-ken" }, handle: "ken", accountRevision: 1 };
    visibility("hidden");
    await mount(component);
    expect(state.fetch).not.toHaveBeenCalled();
  });

  it("ignores a cancelled read that resolves after the visible refresh", async () => {
    const pending: Array<(response: Response) => void> = [];
    state.fetch.mockImplementation(() => new Promise<Response>((resolve) => pending.push(resolve)));
    await mount(component);
    await act(async () => { visibility("hidden"); visibility("visible"); });
    expect(pending).toHaveLength(2);
    await act(async () => { pending[1]!(Response.json({ unread: 3, conversations: [{ unread: 3 }] })); });
    await act(async () => { pending[0]!(Response.json({ unread: 99, conversations: [{ unread: 99 }] })); });
    expect(host.querySelector("a")?.getAttribute("aria-label")).toContain("3 unread");
  });

  it.each([
    ["account", "user-bob", "ken"],
    ["handle", "user-ken", "bob"],
    ["account and handle", "user-bob", "bob"],
  ])("hides the old count when the %s changes, including a failed refresh", async (_change, userId, handle) => {
    await mount(component);
    expect(host.querySelector("a")?.getAttribute("aria-label")).toContain("1 unread");
    let finish: ((response: Response) => void) | undefined;
    state.fetch.mockImplementation(() => new Promise<Response>((resolve) => { finish = resolve; }));
    state.auth = { user: { id: userId }, handle, accountRevision: 1 };
    await mount(component);
    expect(host.querySelector(".siteNavBellBadge")).toBeNull();
    expect(host.querySelector("a")?.getAttribute("aria-label")).not.toContain("unread");
    await act(async () => { finish?.(Response.json({ error: "Unavailable" }, { status: 503 })); });
    expect(host.querySelector(".siteNavBellBadge")).toBeNull();
    state.fetch.mockImplementation(async () => Response.json({ unread: 4, conversations: [{ unread: 4 }] }));
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(host.querySelector("a")?.getAttribute("aria-label")).toContain("4 unread");
  });
});

it.each(["ken", "KEN"])("preserves a pending badge read across equivalent auth updates (%s)", async (handle) => {
  let finish!: (response: Response) => void;
  state.fetch.mockImplementationOnce(() => new Promise<Response>((resolve) => { finish = resolve; }));
  await mount(MessagesLink);
  expect(state.fetch).toHaveBeenCalledOnce();
  const signal = state.fetch.mock.calls[0]![1].signal!;

  state.auth = { ...state.auth, user: { id: "user-ken" }, handle };
  await mount(MessagesLink);
  expect(state.fetch).toHaveBeenCalledOnce();
  expect(signal.aborted).toBe(false);

  await act(async () => { finish(Response.json({ conversations: [{ unread: 4 }] })); });
  expect(host.querySelector("a")?.getAttribute("aria-label")).toBe("Messages, 4 unread");
});

it.each([
  ["account revision", "user-ken", "ken", 2],
  ["user ID", "user-bob", "ken", 1],
  ["canonical handle", "user-ken", "bob", 1],
])("replaces a pending badge read when the %s changes", async (_change, userId, handle, accountRevision) => {
  const pending: Array<(response: Response) => void> = [];
  state.fetch.mockImplementation(() => new Promise<Response>((resolve) => pending.push(resolve)));
  await mount(MessagesLink);
  const signal = state.fetch.mock.calls[0]![1].signal!;
  state.auth = { user: { id: userId }, handle, accountRevision };
  await mount(MessagesLink);
  expect(signal.aborted).toBe(true);
  expect(state.fetch).toHaveBeenCalledTimes(2);
  await act(async () => { pending[1]!(Response.json({ conversations: [{ unread: 4 }] })); });
  await act(async () => { pending[0]!(Response.json({ conversations: [{ unread: 99 }] })); });
  expect(host.querySelector("a")?.getAttribute("aria-label")).toBe("Messages, 4 unread");
});


it("recovers the messages badge on focus after a stalled shared read expires", async () => {
  let finish!: (response: Response) => void;
  state.fetch.mockImplementationOnce(() => new Promise<Response>((resolve) => { finish = resolve; }));
  await mount(MessagesLink);
  expect(state.fetch).toHaveBeenCalledOnce();
  await act(async () => { await vi.advanceTimersByTimeAsync(3_000); });
  state.fetch.mockResolvedValueOnce(Response.json({ conversations: [{ unread: 4 }] }));
  await act(async () => { window.dispatchEvent(new Event("focus")); });
  expect(state.fetch).toHaveBeenCalledTimes(2);
  expect(host.querySelector("a")?.getAttribute("aria-label")).toBe("Messages, 4 unread");
  await act(async () => { finish(Response.json({ conversations: [{ unread: 99 }] })); });
  expect(host.querySelector("a")?.getAttribute("aria-label")).toBe("Messages, 4 unread");
});

describe("mounted Activity invitation inbox", () => {
  const invitation = {
    crewId: "10000000-0000-4000-8000-000000000001",
    invitationId: "10000000-0000-4000-8000-000000000002",
    title: "Friday in Camden",
    hostHandle: "sam",
  };

  function inbox(invitations = [invitation]) {
    state.fetch.mockImplementation(async () => Response.json({ notifications: [], crewInvitations: invitations }));
  }

  // The app-wide setup dialog is a strict modal and the one place a signed-in
  // account claims its handle, so a door on this page would sit inert behind it.
  it("leaves a handle claim to the setup dialog, then opens the feed for the new handle", async () => {
    state.auth.handle = "";
    inbox();
    await mount(ActivityClient);
    expect(host.querySelector(".emptyState")).not.toBeNull();
    expect(host.querySelector(".emptyStateAction")).toBeNull();
    expect(state.fetch.mock.calls.some(([url]) => url.startsWith("/api/notifications"))).toBe(false);

    state.auth = { ...state.auth, handle: "ken" };
    await mount(ActivityClient);
    expect(state.fetch.mock.calls.map(([url]) => url)).toContain("/api/notifications?handle=ken");
    expect(host.querySelector(".activityInvitations .activityVerb")?.textContent).toBe(invitation.title);
  });

  function clickBell() {
    const bell = host.querySelector<HTMLAnchorElement>(".siteNavBell")!;
    bell.addEventListener("click", (event) => event.preventDefault(), { once: true });
    bell.click();
  }

  it("adds and removes invitations when the existing bell poll refreshes", async () => {
    inbox([]);
    await mount(ActivityClient);
    expect(host.querySelector(".activityInvitations")).toBeNull();

    inbox();
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(host.querySelector(".activityInvitations a")?.getAttribute("href"))
      .toBe(`/social/crews/${invitation.crewId}?invitation=${invitation.invitationId}`);

    inbox([]);
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(host.querySelector(".activityInvitations")).toBeNull();
    expect(host.querySelector(".siteNavBellBadge")).toBeNull();
  });

  it("reads an unchanged inbox once a minute and skips a focus just after a read", async () => {
    inbox([]);
    const reads = () => state.fetch.mock.calls.filter(([url, init]) => url.startsWith("/api/notifications") && !init.method).length;
    const marks = () => state.fetch.mock.calls.filter(([, init]) => init.method === "POST").length;
    await mount(ActivityClient);
    const opening = { reads: reads(), marks: marks() };
    await act(async () => { await vi.advanceTimersByTimeAsync(5 * 60_000); });
    expect({ reads: reads() - opening.reads, marks: marks() - opening.marks }).toEqual({ reads: 5, marks: 0 });

    const focusAfter = async (ms: number) => {
      const before = reads();
      await act(async () => { await vi.advanceTimersByTimeAsync(ms); window.dispatchEvent(new Event("focus")); });
      return reads() - before;
    };
    expect(await focusAfter(5_000)).toBe(0);
    expect(await focusAfter(10_000)).toBe(1);
  });

  it("refreshes invitations when the bell opens the current Activity page", async () => {
    inbox([]);
    await mount(ActivityClient);
    inbox();
    await act(async () => clickBell());
    expect(host.querySelector(".activityInvitations .activityVerb")?.textContent).toBe(invitation.title);
  });

  it("discards a pending refresh when the account changes", async () => {
    inbox([]);
    await mount(ActivityClient);
    let finish!: (response: Response) => void;
    state.fetch.mockImplementationOnce(() => new Promise<Response>((resolve) => { finish = resolve; }));
    await act(async () => clickBell());

    state.auth = { user: { id: "user-bob" }, handle: "bob", accountRevision: 2 };
    inbox([]);
    await mount(ActivityClient);
    await act(async () => { finish(Response.json({ crewInvitations: [invitation] })); });
    expect(host.querySelector(".activityInvitations")).toBeNull();
  });
});
