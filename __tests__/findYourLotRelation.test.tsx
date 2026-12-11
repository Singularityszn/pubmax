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
  { id: "1", handle: "sam_mate", displayName: "Sam Mate", relation: "mates" },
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
    href.startsWith("/api/profiles/search") ? search(href, init) : Promise.resolve(json({ following: true })),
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
  it("lists people you may know with the mates you share, and hides them while searching", async () => {
    follow.mayKnow.mockResolvedValue(
      json({ people: [{ handle: "cat", via: ["amy", "ben"], relation: "follows_you" }] }),
    );
    act(() => root?.unmount());
    root = createRoot(host);
    await act(async () => root?.render(createElement(FindYourLot)));
    await act(async () => host.querySelector<HTMLButtonElement>("button")?.click());
    await vi.waitFor(() => expect(rowFor("cat").textContent).toContain("Mates with @amy and @ben"));
    expect(follow.mayKnow).toHaveBeenCalledWith("/api/profiles/may-know", expect.anything(), { requiresIdentity: true });
    expect(buttonIn("cat").textContent).toBe("Follow back");
    await act(async () => buttonIn("cat").click());
    await vi.waitFor(() => expect(buttonIn("cat").textContent).toBe("Mates"));

    await typeQuery("sam");
    await vi.waitFor(() => expect(host.querySelectorAll("li.findLot__row")).toHaveLength(4));
    expect(host.textContent).not.toContain("Mates with @amy");
  });

  it("retries a failed search without making the person retype their handle", async () => {
    search.mockResolvedValueOnce(json({}, 503));
    await typeQuery("sam");
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).not.toBeNull());
    const retry = [...host.querySelectorAll("button")].find((button) => button.textContent === "Try search again");
    expect(retry).toBeDefined();
    await act(async () => retry!.click());
    await vi.waitFor(() => expect(host.querySelectorAll("li.findLot__row")).toHaveLength(4));
    expect(search).toHaveBeenCalledTimes(2);
    expect(host.querySelector<HTMLInputElement>('input[type="search"]')?.value).toBe("sam");
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });

  it("names the viewer in the search so the answer can say who they already follow", async () => {
    await typeQuery("sam");
    await vi.waitFor(() => expect(host.querySelectorAll("li.findLot__row")).toHaveLength(4));
    expect(search).toHaveBeenCalledWith(
      "/api/profiles/search?q=sam&viewer=alice",
      expect.objectContaining({ cache: "no-store" }),
    );
  });

  it("says Mates for a mate and Following for somebody already followed, neither pressable", async () => {
    await typeQuery("sam");
    await vi.waitFor(() => expect(host.querySelectorAll("li.findLot__row")).toHaveLength(4));

    expect(buttonIn("sam_mate").textContent).toBe("Mates");
    expect(buttonIn("sam_mate").disabled).toBe(true);
    expect(rowFor("sam_mate").textContent).toContain("You follow each other");
    expect(buttonIn("sam_followed").textContent).toBe("Following");
    expect(buttonIn("sam_followed").disabled).toBe(true);
  });

  it("offers Follow back to a follower and Follow to a stranger", async () => {
    await typeQuery("sam");
    await vi.waitFor(() => expect(host.querySelectorAll("li.findLot__row")).toHaveLength(4));

    expect(buttonIn("sam_fan").textContent).toBe("Follow back");
    expect(buttonIn("sam_fan").disabled).toBe(false);
    expect(rowFor("sam_fan").textContent).toContain("Follows you");
    expect(buttonIn("sam_new").textContent).toBe("Follow");
    expect(rowFor("sam_new").textContent).not.toContain("Follows you");
  });

  it("turns Follow back into Mates once the follow lands", async () => {
    await typeQuery("sam");
    await vi.waitFor(() => expect(host.querySelectorAll("li.findLot__row")).toHaveLength(4));

    await act(async () => {
      buttonIn("sam_fan").click();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(follow.request).toHaveBeenCalledWith("/api/profiles/sam_fan/follow", expect.objectContaining({ method: "POST" }), { requiresIdentity: true });
    await vi.waitFor(() => expect(buttonIn("sam_fan").textContent).toBe("Mates"));
    expect(buttonIn("sam_fan").disabled).toBe(true);
  });

  it("turns Follow into Following once the follow lands", async () => {
    await typeQuery("sam");
    await vi.waitFor(() => expect(host.querySelectorAll("li.findLot__row")).toHaveLength(4));

    await act(async () => {
      buttonIn("sam_new").click();
      await Promise.resolve();
      await Promise.resolve();
    });

    await vi.waitFor(() => expect(buttonIn("sam_new").textContent).toBe("Following"));
  });

  it("drops a late answer for the previous query instead of painting its relations", async () => {
    // The first search is still on the wire when the viewer types on.
    let releaseFirst: (response: Response) => void = () => undefined;
    let firstSignal: AbortSignal | undefined;
    search
      .mockImplementationOnce((_url: string, init: RequestInit) => {
        firstSignal = init.signal ?? undefined;
        return new Promise<Response>((resolve) => { releaseFirst = resolve; });
      })
      .mockImplementationOnce(async () =>
        json({ matches: [{ id: "7", handle: "samuel", relation: "none" }] }),
      );

    await typeQuery("sam");
    await vi.waitFor(() => expect(search).toHaveBeenCalledTimes(1));
    await typeQuery("samu");
    await vi.waitFor(() => expect(host.querySelectorAll("li.findLot__row")).toHaveLength(1));
    expect(firstSignal?.aborted).toBe(true);

    await act(async () => {
      releaseFirst(json({ matches: MATCHES }));
      await Promise.resolve();
    });
    expect(host.querySelectorAll("li.findLot__row")).toHaveLength(1);
    expect(buttonIn("samuel").textContent).toBe("Follow");
  });

  it("falls back to Follow when the answer carries no relation", async () => {
    search.mockResolvedValueOnce(json({ matches: [{ id: "9", handle: "sam_old" }] }));
    await typeQuery("sam");
    await vi.waitFor(() => expect(host.querySelectorAll("li.findLot__row")).toHaveLength(1));
    expect(buttonIn("sam_old").textContent).toBe("Follow");
  });
});

it("offers revoke all after reopening the hub when the owner has an active link", async () => {
  follow.inviteRead.mockImplementation(async () => json({ active: true }));
  await act(async () => root?.unmount());
  root = createRoot(host);
  await act(async () => root?.render(createElement(FindYourLot)));
  await act(async () => host.querySelector<HTMLButtonElement>("button")?.click());
  await vi.waitFor(() => expect(host.textContent).toContain("Revoke all mutual links"));
  expect(host.querySelector("code")?.textContent).not.toContain("?t=");
});

it("creates a mutual link only after consent, revokes it, and clears it on an account switch", async () => {
  const token = "a".repeat(64);
  expect(follow.request).not.toHaveBeenCalled();
  expect(host.textContent).not.toContain("Revoke all mutual links");
  follow.request.mockImplementation(async (_href: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    return json(body.action === "create_invite" ? { token, maxAccepts: 25, expiresAt: "2099-01-01" } : { status: "ok" });
  });
  function consentButton() {
    const button = [...host.querySelectorAll("button")].find((item) => item.textContent?.includes("create mutual link"));
    if (!button) throw new Error("Consent button missing.");
    expect(button.classList.contains("uiButton--secondary")).toBe(true);
    return button;
  }
  await act(async () => consentButton().click());
  expect(host.querySelector("code")?.textContent).toContain(`?t=${token}`);
  expect(host.textContent).toContain("Revoke all mutual links");
  expect(host.textContent).not.toContain("Agree and create mutual link");
  const revoke = [...host.querySelectorAll("button")].find((item) => item.textContent === "Revoke mutual link");
  if (!revoke) throw new Error("Revoke button missing.");
  expect(revoke.classList.contains("uiButton--ghost")).toBe(true);
  await act(async () => revoke.click());
  expect(host.querySelector("code")?.textContent).not.toContain("?t=");
  expect(host.textContent).not.toContain("Revoke all mutual links");
  await act(async () => consentButton().click());
  const revokeAll = [...host.querySelectorAll("button")].find((item) => item.textContent === "Revoke all mutual links");
  if (!revokeAll) throw new Error("Revoke-all button missing.");
  expect(revokeAll.classList.contains("uiButton--ghost")).toBe(true);
  await act(async () => revokeAll.click());
  expect(host.textContent).toContain("All mutual links revoked");
  expect(host.textContent).not.toContain("Revoke all mutual links");
  identity.handle = "bob";
  identity.revision += 1;
  await act(async () => root?.render(createElement(FindYourLot)));
  expect(host.querySelector("code")?.textContent).toContain("/add/bob");
  expect(host.textContent).not.toContain(token);
  expect(host.textContent).not.toContain("Revoke all mutual links");
  expect(follow.request.mock.calls.map((call) => JSON.parse(String(call[1]?.body)).action)).toEqual(["create_invite", "revoke_invite", "create_invite", "revoke_all_invites"]);
});

it("drops a create-invite response that arrives after an account switch", async () => {
  let release: (response: Response) => void = () => undefined;
  follow.request.mockImplementationOnce(() => new Promise<Response>((resolve) => { release = resolve; }));
  const button = [...host.querySelectorAll("button")].find((item) => item.textContent?.includes("create mutual link"));
  if (!button) throw new Error("Consent button missing.");
  await act(async () => button.click());
  identity.handle = "bob";
  identity.revision += 1;
  await act(async () => root?.render(createElement(FindYourLot)));
  await act(async () => release(json({ token: "a".repeat(64) })));
  expect(host.textContent).not.toContain("a".repeat(64));
  expect(host.querySelector("code")?.textContent).toContain("/add/bob");
});

it("shares the public add URL inside a native shell", async () => {
  identity.native = true;
  await act(async () => root?.render(createElement(FindYourLot)));
  expect(host.querySelector("code")?.textContent).toBe("https://pubmaxxing.com/add/alice");
});

it("keeps the shown mutual link when the server refuses revoke-all", async () => {
  const token = "b".repeat(64);
  follow.request.mockResolvedValueOnce(json({ token, maxAccepts: 25, expiresAt: "2099-01-01" }));
  const consent = [...host.querySelectorAll("button")].find((item) => item.textContent?.includes("create mutual link"));
  if (!consent) throw new Error("Consent button missing.");
  await act(async () => consent.click());
  expect(host.querySelector("code")?.textContent).toContain(`?t=${token}`);
  follow.request.mockResolvedValueOnce(json({ error: { message: "Unavailable" } }, 503));
  const revokeAll = [...host.querySelectorAll("button")].find((item) => item.textContent === "Revoke all mutual links");
  if (!revokeAll) throw new Error("Revoke-all button missing.");
  await act(async () => revokeAll.click());
  expect(host.textContent).not.toContain("All mutual links revoked");
  expect(host.querySelector('[role="status"]')?.textContent).toBeTruthy();
  expect(host.querySelector("code")?.textContent).toContain(`?t=${token}`);
});
