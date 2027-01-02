// @vitest-environment jsdom

// Find-your-lot search knows where each match already stands with the viewer, so
// a mate is never offered a Follow they have already pressed. The server names
// the relation (`/api/profiles/search?viewer=`); this surface only has to say it.

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/components/social/StoryDialog", () => ({
  default: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("@/components/social/StarterPacks", () => ({ default: () => null }));

vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) =>
    createElement("a", { href, ...props }, children),
}));

const identity = vi.hoisted(() => ({ revision: 0, handle: "alice", native: false }));

vi.mock("@/lib/nativePlatform", () => ({ isNativeApp: () => identity.native }));

vi.mock("@/components/auth/AuthProvider", () => ({
  useAuth: () => ({ accountRevision: identity.revision, user: { id: identity.handle } }),
}));
vi.mock("@/components/auth/useViewerSession", () => ({
  useViewerSession: () => ({
    phase: "signed-in",
    signedIn: true,
    signedOut: false,
    unresolved: false,
  }),
}));
vi.mock("@/components/auth/useViewerHandle", () => ({
  useViewerHandle: () => identity.handle,
}));
vi.mock("@/lib/useSocialFriendsLaunch", () => ({
  useSocialFriendsLaunch: () => true,
}));

const follow = vi.hoisted(() => ({ request: vi.fn(), mayKnow: vi.fn(), inviteRead: vi.fn() }));
vi.mock("@/lib/authedFetch", () => ({
  authedActionFetch: follow.request,
  authedFetch: (url: string, init: RequestInit, options: unknown) =>
    url.endsWith("/follow") ? follow.inviteRead(url, init, options) : follow.mayKnow(url, init, options),
}));

import FindYourLot from "@/components/social/FindYourLot";

const MATCHES = [
  { id: "1", handle: "sam_mate", displayName: "Sam Friend", relation: "mates" },
  { id: "2", handle: "sam_followed", relation: "following" },
  { id: "3", handle: "sam_fan", relation: "follows_you" },
  { id: "4", handle: "sam_new", relation: "none" },
];

let host: HTMLDivElement;
let root: Root | null;
let search: ReturnType<typeof vi.fn<(url: string, init: RequestInit) => Promise<Response>>>;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function rowFor(handle: string): HTMLElement {
  const row = [...host.querySelectorAll("li.findLot__row")].find((item) =>
    (item.textContent ?? "").includes(handle),
  );
  if (!(row instanceof HTMLElement)) throw new Error(`No row for ${handle}`);
  return row;
}

function buttonIn(handle: string): HTMLButtonElement {
  const control = rowFor(handle).querySelector("button");
  if (!(control instanceof HTMLButtonElement)) throw new Error(`No button for ${handle}`);
  return control;
}

async function typeQuery(value: string): Promise<void> {
  const input = host.querySelector("input[type=search]");
  if (!(input instanceof HTMLInputElement)) throw new Error("Search field not found");
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  await act(async () => {
    setter?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  identity.native = false;
  identity.revision = 0;
  identity.handle = "alice";
  search = vi.fn(async () => json({ matches: MATCHES }));
  vi.stubGlobal("fetch", search);
  follow.request.mockReset();
  follow.request.mockImplementation((href: string, init: RequestInit) =>
    href.startsWith("/api/profiles/search") ? search(href, init) : Promise.resolve(json({ following: true, mutual: true })),
  );
  follow.mayKnow.mockReset();
  follow.mayKnow.mockResolvedValue(json({ people: [] }));
  follow.inviteRead.mockReset();
  follow.inviteRead.mockImplementation(async () => json({ active: false }));
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root?.render(createElement(FindYourLot));
  });
  await act(async () => host.querySelector<HTMLButtonElement>("button")?.click());
});

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  host.remove();
  vi.unstubAllGlobals();
});

describe("FindYourLot relation", () => {
  it("lists people you may know with the friends you share, and hides them while searching", async () => {
    follow.mayKnow.mockResolvedValue(
      json({ people: [{ handle: "cat", via: ["amy", "ben"], relation: "follows_you" }] }),
    );
    act(() => root?.unmount());
    root = createRoot(host);
    await act(async () => root?.render(createElement(FindYourLot)));
    await act(async () => host.querySelector<HTMLButtonElement>("button")?.click());
    await vi.waitFor(() => expect(rowFor("cat").textContent).toContain("Friends with @amy and @ben"));
    expect(follow.mayKnow).toHaveBeenCalledWith("/api/profiles/may-know", expect.anything(), { requiresIdentity: true });
    expect(buttonIn("cat").textContent).toBe("Follow back");
    await act(async () => buttonIn("cat").click());
    await vi.waitFor(() => expect(buttonIn("cat").textContent).toBe("Friends"));

    await typeQuery("sam");
    await vi.waitFor(() => expect(host.querySelectorAll("li.findLot__row")).toHaveLength(4));
    expect(host.textContent).not.toContain("Friends with @amy");
  });
});

it("creates a mutual link only after consent, revokes it, and clears it on an account switch", async () => {
  const token = "a".repeat(64);
  expect(follow.request).not.toHaveBeenCalled();
  expect(host.textContent).not.toContain("Turn off all auto-add links");
  follow.request.mockImplementation(async (_href: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    return json(body.action === "create_invite" ? { token, maxAccepts: 25, expiresAt: "2099-01-01" } : { status: "ok" });
  });
  function consentButton() {
    const button = [...host.querySelectorAll("button")].find((item) => item.textContent?.includes("make auto-add link"));
    if (!button) throw new Error("Consent button missing.");
    expect(button.classList.contains("uiButton--secondary")).toBe(true);
    return button;
  }
  await act(async () => consentButton().click());
  expect(host.querySelector("code")?.textContent).toContain(`?t=${token}`);
  expect(host.textContent).toContain("Turn off all auto-add links");
  expect(host.textContent).not.toContain("Agree and make auto-add link");
  const revokeAll = [...host.querySelectorAll("button")].find((item) => item.textContent === "Turn off all auto-add links");
  if (!revokeAll) throw new Error("Revoke-all button missing.");
  expect(revokeAll.classList.contains("uiButton--ghost")).toBe(true);
  await act(async () => revokeAll.click());
  expect(host.textContent).toContain("All auto-add links are off");
  expect(host.textContent).not.toContain("Turn off all auto-add links");
  identity.handle = "bob";
  identity.revision += 1;
  await act(async () => root?.render(createElement(FindYourLot)));
  expect(host.querySelector("code")?.textContent).toContain("/add/bob");
  expect(host.textContent).not.toContain(token);
  expect(host.textContent).not.toContain("Turn off all auto-add links");
  expect(follow.request.mock.calls.map((call) => JSON.parse(String(call[1]?.body)).action)).toEqual(["create_invite", "revoke_all_invites"]);
});

it("gives each person a new mutual link after each share", async () => {
  const tokens = ["a", "b", "c"].map((digit) => digit.repeat(64));
  let made = 0;
  follow.request.mockImplementation(async () => json({ token: tokens[made++] }));
  const copied: string[] = [];
  vi.stubGlobal("navigator", new Proxy(navigator, {
    get: (target, key) => key === "clipboard" ? { writeText: async (text: string) => { copied.push(text); } } : Reflect.get(target, key, target),
  }));
  const press = async (label: string) => {
    const button = [...host.querySelectorAll("button")].find((item) => item.textContent === label);
    if (!button) throw new Error(`${label} missing.`);
    await act(async () => button.click());
  };
  try {
    await press("Copy link");
    expect(copied[0]).not.toContain("?t=");
    expect(made).toBe(0);
    await press("Agree and make auto-add link");
    await press("Copy link");
    await press("Copy link");
    expect(copied.slice(1).map((url) => new URL(url).searchParams.get("t"))).toEqual(tokens.slice(0, 2));
    expect(host.textContent).toContain("Link copied.");
  } finally {
    vi.unstubAllGlobals();
  }
});

it("makes no new link when a share finishes after every link is revoked", async () => {
  let finishShare: () => void = () => undefined;
  follow.request.mockImplementation(async (_href: string, init: RequestInit) =>
    json(JSON.parse(String(init.body)).action === "create_invite" ? { token: "a".repeat(64) } : { status: "ok" }));
  vi.stubGlobal("navigator", new Proxy(navigator, {
    get: (target, key) => key === "clipboard"
      ? { writeText: () => new Promise<void>((resolve) => { finishShare = resolve; }) }
      : Reflect.get(target, key, target),
  }));
  const press = async (label: string) => {
    const button = [...host.querySelectorAll("button")].find((item) => item.textContent === label);
    if (!button) throw new Error(`${label} missing.`);
    await act(async () => button.click());
  };
  await press("Agree and make auto-add link");
  await press("Copy link");
  await press("Turn off all auto-add links");
  await act(async () => finishShare());
  expect(follow.request.mock.calls.map((call) => JSON.parse(String(call[1]?.body)).action)).toEqual(["create_invite", "revoke_all_invites"]);
  expect(host.querySelector("code")?.textContent).not.toContain("?t=");
});

it("still offers a new mutual link on a later visit, while an earlier one is active", async () => {
  follow.inviteRead.mockImplementation(async () => json({ active: true }));
  act(() => root?.unmount());
  root = createRoot(host);
  await act(async () => root?.render(createElement(FindYourLot)));
  await act(async () => host.querySelector<HTMLButtonElement>("button")?.click());
  const labels = [...host.querySelectorAll("button")].map((item) => item.textContent);
  expect(labels).toContain("Agree and make auto-add link");
  expect(labels).toContain("Turn off all auto-add links");
});

it("drops a create-invite response that arrives after an account switch", async () => {
  let release: (response: Response) => void = () => undefined;
  follow.request.mockImplementationOnce(() => new Promise<Response>((resolve) => { release = resolve; }));
  const button = [...host.querySelectorAll("button")].find((item) => item.textContent?.includes("make auto-add link"));
  if (!button) throw new Error("Consent button missing.");
  await act(async () => button.click());
  identity.handle = "bob";
  identity.revision += 1;
  await act(async () => root?.render(createElement(FindYourLot)));
  await act(async () => release(json({ token: "a".repeat(64) })));
  expect(host.textContent).not.toContain("a".repeat(64));
  expect(host.querySelector("code")?.textContent).toContain("/add/bob");
});

it("keeps the shown mutual link when the server refuses revoke-all", async () => {
  const token = "b".repeat(64);
  follow.request.mockResolvedValueOnce(json({ token, maxAccepts: 25, expiresAt: "2099-01-01" }));
  const consent = [...host.querySelectorAll("button")].find((item) => item.textContent?.includes("make auto-add link"));
  if (!consent) throw new Error("Consent button missing.");
  await act(async () => consent.click());
  expect(host.querySelector("code")?.textContent).toContain(`?t=${token}`);
  follow.request.mockResolvedValueOnce(json({ error: { message: "Unavailable" } }, 503));
  const revokeAll = [...host.querySelectorAll("button")].find((item) => item.textContent === "Turn off all auto-add links");
  if (!revokeAll) throw new Error("Revoke-all button missing.");
  await act(async () => revokeAll.click());
  expect(host.textContent).not.toContain("All auto-add links are off");
  expect(host.querySelector('[role="status"]')?.textContent).toBeTruthy();
  expect(host.querySelector("code")?.textContent).toContain(`?t=${token}`);
});
