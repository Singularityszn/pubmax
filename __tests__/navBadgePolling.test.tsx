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

import { setProviderIdentity } from "@/lib/authProviderRevision";
import { invalidateMessagesInbox } from "@/lib/messagesInboxClient";
import { dropBellAnswer } from "@/lib/notificationBellRead";
import MessagesLink from "@/components/nav/MessagesLink";
import NotificationBell from "@/components/nav/NotificationBell";
import CheapPintPingPrompt from "@/components/pwa/CheapPintPingPrompt";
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
  dropBellAnswer();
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

it.each([
  ["activity bell", NotificationBell],
  ["cheap pint ping", CheapPintPingPrompt],
] as const)("%s: a new user object with the same id sends no extra read, a new person is read at once", async (_name, component) => {
  state.fetch.mockImplementation(() => new Promise<Response>(() => undefined));
  await mount(component);
  const kenRead = state.fetch.mock.calls[0]![1].signal!;
  state.auth = { ...state.auth, user: { id: "user-ken" } };
  await mount(component);
  expect(state.fetch).toHaveBeenCalledTimes(1);
  expect(kenRead.aborted).toBe(false);

  state.auth = { ...state.auth, user: { id: "user-bob" } };
  await mount(component);
  expect(kenRead.aborted).toBe(true);
  expect(state.fetch).toHaveBeenCalledTimes(2);

  state.auth = { ...state.auth, user: null };
  await mount(component);
  expect(state.fetch.mock.calls[1]![1].signal!.aborted).toBe(true);
  expect(state.fetch).toHaveBeenCalledTimes(2);
});

describe("the bell's held answer between pages", () => {
  let page = 0;
  async function openPage(component: typeof MessagesLink = NotificationBell) {
    page += 1;
    await act(async () => root.render(createElement(component, { key: page })));
  }
  const label = () => host.querySelector(".siteNavBell")?.getAttribute("aria-label");

  it("never shows one account's count to another, or to the same account after a sign-out", async () => {
    setProviderIdentity("supabase", "user-ken");
    await openPage();
    await openPage();
    expect(label()).toBe("Activity: 1 unread");
    expect(state.fetch).toHaveBeenCalledTimes(1);

    state.fetch.mockImplementation(() => new Promise<Response>(() => undefined));
    state.auth = { user: { id: "user-bob" }, handle: "ken", accountRevision: 2 };
    setProviderIdentity("supabase", "user-bob");
    await openPage();
    expect(label()).toBe("Activity");
    expect(state.fetch).toHaveBeenCalledTimes(2);

    state.auth = { user: { id: "user-ken" }, handle: "ken", accountRevision: 3 };
    setProviderIdentity("supabase", "user-ken");
    await openPage();
    expect(label()).toBe("Activity");
    expect(state.fetch).toHaveBeenCalledTimes(3);
  });

  it("does not bring a badge back after Activity marks it read", async () => {
    let unread = 3;
    state.fetch.mockImplementation(async (_url, init) => {
      if (init.method === "POST") unread = 0;
      return Response.json({ notifications: [], unread });
    });
    await openPage();
    await openPage();
    expect(label()).toBe("Activity: 3 unread");
    expect(state.fetch).toHaveBeenCalledTimes(1);

    await openPage(ActivityClient);
    expect(unread).toBe(0);
    await openPage();
    expect(label()).toBe("Activity");
  });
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

  function clickBell() {
    const bell = host.querySelector<HTMLAnchorElement>(".siteNavBell")!;
    bell.addEventListener("click", (event) => event.preventDefault(), { once: true });
    bell.click();
  }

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
