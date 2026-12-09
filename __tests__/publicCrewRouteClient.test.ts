// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true;
const CREW_A = "50000000-0000-4000-8000-000000000001";
const CREW_B = "50000000-0000-4000-8000-000000000002";
const responseBody = vi.hoisted(() => ({
  discardBody: vi.fn(),
}));
const navigation = vi.hoisted(() => ({ push: vi.fn() }));
const state = vi.hoisted(() => ({
  identityResolved: true,
  identityUnavailable: false,
  provider: "clerk" as "clerk" | "supabase" | "signed-out",
  providerUserId: "clerk-actor-a" as string | null,
  hasHandle: true,
  providerAuthState: "authenticated" as
    | "authenticated"
    | "signed-out"
    | "unresolved"
    | "unavailable",
  socialLaunchEnabled: true,
  accountRevision: 1,
  handle: "reader" as string | null,
  privateState: "none" as "none" | "pending" | "member",
  privateStatus: 200,
  privateCode: "not_found",
  privateResponses: "ready" as "ready" | "deferred",
  publicStatus: 200,
  shared: false,
  publicCalls: [] as string[],
  stillTrue: null as null | {
    saidYes: number | null;
    markedHere: number | null;
    listedPint: null;
  },
  publicResponses: new Map<string, "ready" | "deferred">(),
  deferredPublic: new Map<string, Array<(response: Response) => void>>(),
  deferredJoin: [] as Array<(response: Response) => void>,
  deferredPrivate: [] as Array<(response: Response) => void>,
  actionCalls: [] as string[],
  writes: [] as RequestInit[],
  analyticsPayloads: [] as Array<{ name: string; props: Record<string, unknown>; analyticsConsent: boolean }>,
}));
function preview(crewId: string, title = crewId === CREW_A ? "Friday in Camden" : "Saturday in Soho") {
  return {
    kind: "public" as const,
    crewId,
    title,
    hostHandle: "host",
    startsAt: "2026-08-23T18:30:00.000Z",
    meetingPoint: {
      kind: "venue" as const,
      name: crewId === CREW_A ? "Camden Arms" : "Soho Arms",
      lat: 51.541,
      lng: -0.142,
    },
    area: null,
    placesLeft: null,
    spendBand: null,
    ...(state.stillTrue ? { stillTrue: state.stillTrue } : {}),
  };
}
function privatePreview(crewId: string) {
  return {
    kind: "preview",
    title: preview(crewId).title,
    phase: "planning",
    nightArea: "london",
    startsAt: "2026-08-23T18:30:00.000Z",
    joinRequestState: state.privateState === "pending" ? "pending" : "none",
  };
}
function privateMember(crewId: string) {
  return {
    kind: "member",
    crewId,
    title: preview(crewId).title,
    visibility: "open",
    phase: "planning",
    nightArea: "london",
    startsAt: "2026-08-23T18:30:00.000Z",
    authorityRevision: 1,
    viewer: {
      memberId: "30000000-0000-4000-8000-000000000001",
      role: "member",
    },
    owner: {
      memberId: "30000000-0000-4000-8000-000000000002",
      handle: "host",
    },
    members: [],
  };
}
function publicResponse(crewId: string): Response {
  if (state.publicStatus !== 200) {
    const status = state.publicStatus;
    return new Response(JSON.stringify({ code: "not_found" }), { status });
  }
  if (state.shared) return Response.json({ ...privatePreview(crewId), crewId, acceptsRequests: true });
  return Response.json(preview(crewId));
}
function actionResponse(crewId: string): Response {
  if (state.privateStatus !== 200) {
    const status = state.privateStatus;
    return new Response(JSON.stringify({ code: state.privateCode }), { status });
  }
  if (state.privateState === "member") return Response.json(privateMember(crewId));
  return Response.json(privatePreview(crewId));
}
vi.mock("next/navigation", () => ({
  useRouter: () => navigation,
}));
vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) =>
    createElement("a", { href: String(href), ...props }, children),
}));
vi.mock("@/components/auth/AuthProvider", () => ({
  useAuth: () => ({
    // Clerk-backed Social identity has no Supabase session. The component
    // must use the provider-neutral revision seam for both providers.
    identityResolved: state.identityResolved,
    identityUnavailable: state.identityUnavailable,
    providerAuthState: state.providerAuthState,
    accountRevision: state.accountRevision,
    handle: state.providerUserId && state.hasHandle ? state.handle : null,
    session:
      state.provider === "supabase" && state.providerUserId
        ? { user: { id: state.providerUserId } }
        : null,
    user:
      state.provider === "supabase" && state.providerUserId
        ? { id: state.providerUserId }
        : null,
  }),
}));
vi.mock("@/components/auth/authContext", async () => {
  const { useAuth } = await import("@/components/auth/AuthProvider");
  return { useAuth };
});
vi.mock("@/lib/responseBody", () => responseBody);
vi.mock("@/lib/posthogClient", () => ({
  capturePosthogPageview: vi.fn(),
  posthogSessionId: () => null,
  syncPosthogConsent: vi.fn(),
}));
vi.mock("@/lib/useSocialFriendsLaunch", () => ({
  useSocialFriendsLaunch: () => state.socialLaunchEnabled,
}));
vi.mock("@/components/nav/SiteNav", () => ({
  default: () => createElement("nav", null, "Navigation"),
}));
vi.mock("@/app/social/crews/[crewId]/CrewDetailClient", () => ({
  default: ({ crewId }: { crewId: string }) =>
    createElement("div", { "data-testid": "crew-detail" }, `Member detail ${crewId}`),
}));
vi.mock("@/lib/authedFetch", () => ({
  authedFetch: (input: RequestInfo | URL, init?: RequestInit) => fetch(input, init),
  authedActionFetch: vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    state.actionCalls.push(`${init?.method ?? "GET"} ${url}`);
    if ((init?.method === "POST" || init?.method === "DELETE") && url.split("?", 1)[0]?.endsWith("/join-requests")) {
      state.writes.push(init);
      return new Promise<Response>((resolve) => state.deferredJoin.push(resolve));
    }
    if (state.privateResponses === "deferred") {
      return new Promise<Response>((resolve) => state.deferredPrivate.push(resolve));
    }
    const crewId = url.includes(CREW_B) ? CREW_B : CREW_A;
    return Promise.resolve(actionResponse(crewId));
  }),
}));
import { stillTrueDoorKey } from "@/lib/accountClaimReturnTo";
import { markDoorTaken } from "@/lib/doorMarker";
import PublicCrewRouteClient from "@/components/social/PublicCrewRouteClient";
import { setAnalyticsConsent } from "@/lib/analytics";
let container: HTMLDivElement;
let root: Root;
async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 15));
  });
}
async function renderCrew(props: Partial<Parameters<typeof PublicCrewRouteClient>[0]> = {}): Promise<void> {
  await act(async () => {
    root.render(createElement(PublicCrewRouteClient, { crewId: CREW_A, invitationId: null, ...props }));
  });
}
beforeEach(() => {
  state.identityResolved = true;
  state.identityUnavailable = false;
  state.provider = "clerk";
  state.providerUserId = "clerk-actor-a";
  state.hasHandle = true;
  state.providerAuthState = "authenticated";
  state.accountRevision = 1;
  state.handle = "reader";
  state.privateState = "none";
  state.privateStatus = 200;
  state.privateCode = "not_found";
  state.privateResponses = "ready";
  state.publicStatus = 200;
  state.shared = false;
  state.socialLaunchEnabled = true;
  state.publicCalls = [];
  state.stillTrue = null;
  navigation.push.mockReset();
  window.history.replaceState({}, "", "/");
  state.publicResponses = new Map([
    [CREW_A, "ready"],
    [CREW_B, "ready"],
  ]);
  state.deferredPublic = new Map();
  state.deferredJoin = [];
  state.deferredPrivate = [];
  state.actionCalls = [];
  state.writes = [];
  state.analyticsPayloads = [];
  localStorage.clear();
  setAnalyticsConsent(false);
  vi.stubGlobal("navigator", { doNotTrack: "0" });
  responseBody.discardBody.mockReset();
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "/api/events") {
        state.analyticsPayloads.push(JSON.parse(String(init?.body)));
        return Promise.resolve(new Response(null, { status: 204 }));
      }
      state.publicCalls.push(url);
      const crewId = url.includes(CREW_B) ? CREW_B : CREW_A;
      if (state.publicResponses.get(crewId) === "deferred") {
        return new Promise<Response>((resolve) => {
          const pending = state.deferredPublic.get(crewId) ?? [];
          pending.push(resolve);
          state.deferredPublic.set(crewId, pending);
        });
      }
      return Promise.resolve(publicResponse(crewId));
    }),
  );
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  setAnalyticsConsent(false);
  localStorage.clear();
  vi.unstubAllGlobals();
});
describe("public open-crawl request analytics", () => {
  // P0 item 7 counts a first successful request only, with analytics consent.
  // Driving the rendered button rejects instrumentation on the wrong page.
  it.each([
    { consent: true, replayed: false, status: 200, expected: 1 },
    { consent: true, replayed: true, status: 200, expected: 0 },
    { consent: false, replayed: false, status: 200, expected: 0 },
    { consent: true, replayed: false, status: 503, expected: 0 },
  ])("sends $expected events with consent=$consent, replayed=$replayed, status=$status", async ({ consent, replayed, status, expected }) => {
    setAnalyticsConsent(consent);
    await renderCrew();
    await settle();
    const ask = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find(
      (button) => button.textContent?.trim() === "Request to join",
    );
    expect(ask).not.toBeUndefined();
    await act(async () => ask?.click());
    expect(state.actionCalls.filter((call) => call === `POST /api/social/crews/${CREW_A}/join-requests`)).toHaveLength(1);
    expect(state.deferredJoin).toHaveLength(1);
    await act(async () => state.deferredJoin[0]?.(Response.json(
      { code: status === 200 ? "requested" : "unavailable", replayed },
      { status },
    )));
    await settle();
    if (status === 200) expect(container.textContent).toContain("Pending");
    else expect(container.textContent).not.toContain("Pending");
    expect(state.analyticsPayloads).toHaveLength(expected);
    if (expected) expect(state.analyticsPayloads[0]).toMatchObject({
      name: "crew_join_requested",
      props: {},
      analyticsConsent: true,
    });
  });
});
describe("PublicCrewRouteClient identity and crew boundaries", () => {
  it("does not offer invitation sign-in when a live user precedes the provider answer", async () => {
    state.provider = "supabase";
    state.providerUserId = "supabase-actor-a";
    state.providerAuthState = "signed-out";
    state.publicStatus = 404;
    state.privateStatus = 404;
    await act(async () => {
      root.render(createElement(PublicCrewRouteClient, {
        crewId: CREW_A,
        invitationId: "60000000-0000-4000-8000-000000000001",
      }));
    });
    expect(container.querySelector('a[href^="/login"]')).toBeNull();
    expect(container.textContent).toContain("This crew isn't open to you.");
  });
  it.each(["unresolved", "unavailable", "authenticated", "signed-out"] as const)(
    "offers invitation sign-in only after a signed-out answer: %s",
    async (providerAuthState) => {
      const invitationId = "60000000-0000-4000-8000-000000000001";
      state.providerAuthState = providerAuthState;
      state.providerUserId = null;
      state.identityResolved = providerAuthState === "signed-out" || providerAuthState === "authenticated";
      state.publicStatus = 404;
      state.privateStatus = 404;
      await renderCrew({ invitationId });
      const signIn = container.querySelector<HTMLAnchorElement>('a[href^="/login"]');
      if (providerAuthState === "signed-out") {
        expect(signIn).not.toBeNull();
        const destination = new URL(signIn!.href);
        expect(destination.pathname).toBe("/login");
        expect(destination.searchParams.get("from")).toBe(`/social/crews/${CREW_A}?invitation=${invitationId}`);
      } else {
        expect(signIn).toBeNull();
      }
    },
  );
  it.each([200, 404])("recovers after handle setup with public status %i without showing crawl data", async (publicStatus) => {
    state.publicStatus = publicStatus;
    state.privateStatus = 403;
    state.privateCode = "SOCIAL_ONBOARDING_REQUIRED";
    await act(async () => root.render(createElement(PublicCrewRouteClient, { crewId: CREW_A, invitationId: null })));
    expect(container.textContent).toContain("Choose a handle to use Social.");
    expect(container.querySelector('a.crews__button[href="/social"]')?.textContent).toBe("Set up Social");
    expect(container.textContent).not.toContain("Friday in Camden");
    expect(container.textContent).not.toContain("Request to join");
    state.privateStatus = 200;
    state.publicStatus = 200;
    state.accountRevision += 1;
    await act(async () => root.render(createElement(PublicCrewRouteClient, { crewId: CREW_A, invitationId: null })));
    expect(container.textContent).toContain(publicStatus === 200 ? "Friday in Camden" : `Member detail ${CREW_A}`);
    expect(container.textContent).not.toContain("Set up Social");
  });

  it("re-reads the crawl when a handle is claimed in the account sheet", async () => {
    Object.assign(state, { handle: null, publicStatus: 404 });
    await renderCrew();
    await settle();
    expect(container.textContent).not.toContain("Member detail");
    state.handle = "newpal";
    await renderCrew();
    await settle();
    expect(container.textContent).toContain("Member detail");
  });

  it("keeps a failed cancellation pending and retries with the same command key", async () => {
    state.privateState = "pending";
    await act(async () => root.render(createElement(PublicCrewRouteClient, { crewId: CREW_A, invitationId: null })));
    const cancel = () => Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find((button) => button.textContent === "Cancel request");
    expect(cancel()).toBeDefined();
    await act(async () => cancel()?.click());
    await act(async () => state.deferredJoin[0]?.(Response.json({ error: "Cancellation unavailable" }, { status: 503 })));
    expect(container.textContent).toContain("Pending");
    expect(container.textContent).toContain("Cancellation unavailable");
    expect(cancel()?.disabled).toBe(false);
    await act(async () => cancel()?.click());
    const key = new Headers(state.writes[0]?.headers).get("idempotency-key");
    expect(key).toBeTruthy();
    expect(new Headers(state.writes[1]?.headers).get("idempotency-key")).toBe(key);
    await act(async () => state.deferredJoin[1]?.(Response.json({ code: "cancelled" })));
    expect(container.textContent).not.toContain("Pending");
    expect(container.textContent).not.toContain("Cancellation unavailable");
    expect(container.querySelector<HTMLButtonElement>(".crews__button--primary")?.disabled).toBe(false);
  });
  it.each([200, 503])("ignores a late cancellation answer after an account change: %i", async (status) => {
    state.privateState = "pending";
    await act(async () => root.render(createElement(PublicCrewRouteClient, { crewId: CREW_A, invitationId: null })));
    const cancel = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find((button) => button.textContent === "Cancel request");
    expect(cancel).toBeDefined();
    await act(async () => cancel?.click());
    state.accountRevision += 1;
    state.privateState = "none";
    await act(async () => root.render(createElement(PublicCrewRouteClient, { crewId: CREW_A, invitationId: null })));
    await act(async () => state.deferredJoin[0]?.(Response.json({ code: "cancelled", error: "Old account error" }, { status })));
    expect(container.textContent).not.toContain("Pending");
    expect(container.textContent).not.toContain("Old account error");
    expect(container.querySelector<HTMLButtonElement>(".crews__button--primary")?.disabled).toBe(false);
  });
  it("keeps a suspended reader behind the protected refusal", async () => {
    state.privateStatus = 403;
    state.privateCode = "SOCIAL_ACCOUNT_SUSPENDED";
    await act(async () => root.render(createElement(PublicCrewRouteClient, { crewId: CREW_A, invitationId: null })));
    expect(container.textContent).toContain("Could not load this crew.");
    expect(container.textContent).not.toContain("Set up Social");
    expect(container.textContent).not.toContain("Friday in Camden");
  });
  it("keeps a crawl hidden when the signed-in reader is refused access", async () => {
    state.privateStatus = 404;
    await renderCrew();
    await settle();

    expect(container.textContent).toContain("This crew isn't open to you.");
    expect(container.textContent).not.toContain("Friday in Camden");
  });

  it("carries a private share through sign-in and uses it to request a place", async () => {
    const share = "a".repeat(32);
    state.shared = true;
    state.providerAuthState = "signed-out";
    const page = createElement(PublicCrewRouteClient, { crewId: CREW_A, invitationId: null, share });
    await act(async () => root.render(page));
    const request = container.querySelector<HTMLButtonElement>(".crews__button--primary");
    expect(request?.textContent).toBe("Request to join");
    await act(async () => request?.click());
    expect(navigation.push).toHaveBeenCalledWith(`/login?mode=signin&from=${encodeURIComponent(`/social/crews/${CREW_A}?there=1&share=${share}`)}`);
    expect(state.deferredJoin).toHaveLength(0);

    window.history.replaceState({}, "", `/social/crews/${CREW_A}?there=1&share=${share}`);
    state.providerAuthState = "authenticated";
    state.accountRevision += 1;
    await renderCrew({ share });
    expect(state.actionCalls).toContain(`POST /api/social/crews/${CREW_A}/join-requests?share=${share}`);
    await act(async () => state.deferredJoin[0]?.(Response.json({ code: "requested", replayed: false })));
    expect(container.querySelector('[role="status"]')?.textContent).toBe("Pending");

    const cancel = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find(
      (button) => button.textContent === "Cancel request",
    );
    expect(cancel).toBeDefined();
    await act(async () => cancel?.click());
    expect(state.actionCalls).toContain(`DELETE /api/social/crews/${CREW_A}/join-requests?share=${share}`);
    expect(state.writes[1]).toMatchObject({ body: "{}", credentials: "same-origin" });
    const cancelHeaders = new Headers(state.writes[1]?.headers);
    expect(cancelHeaders.get("content-type")).toBe("application/json");
    expect(cancelHeaders.get("idempotency-key")).not.toBe(new Headers(state.writes[0]?.headers).get("idempotency-key"));
    await act(async () => state.deferredJoin[1]?.(Response.json({ code: "cancelled", replayed: false })));
    expect(container.querySelector<HTMLButtonElement>(".crews__button--primary")?.textContent).toBe("Request to join");
    await act(async () => container.querySelector<HTMLButtonElement>(".crews__button--primary")?.click());
    expect(new Headers(state.writes[2]?.headers).get("idempotency-key")).not.toBe(new Headers(state.writes[0]?.headers).get("idempotency-key"));
    await act(async () => state.deferredJoin[2]?.(Response.json({ code: "requested", replayed: false })));
    expect(container.querySelector('[role="status"]')?.textContent).toBe("Pending");

    state.privateState = "member";
    await act(async () => window.dispatchEvent(new Event("focus")));
    expect(container.querySelector('[data-testid="crew-detail"]')).not.toBeNull();
  });

  it("renders static Social preview and skips crew reads during rollback", async () => {
    state.socialLaunchEnabled = false;
    await renderCrew();
    await settle();

    expect(state.publicCalls).toEqual([]);
    expect(state.actionCalls).toEqual([]);
    expect(container.textContent).toContain(
      "Social preview is invite-only for now. It opens more widely soon.",
    );
    expect(container.textContent).not.toContain("Could not load this crew.");
    expect(container.textContent).not.toContain("Request to join");
  });

  it("loads protected Social state when identity is resolved without a Supabase session", async () => {
    state.privateState = "member";
    await renderCrew();
    await settle();

    expect(state.actionCalls).toContain(`GET /api/social/crews/${CREW_A}`);
    expect(container.querySelector('[data-testid="crew-detail"]')).not.toBeNull();
  });

  it("routes an authenticated invitation through CrewDetailClient before public preview", async () => {
    await act(async () => {
      root.render(
        createElement(PublicCrewRouteClient, {
          crewId: CREW_A,
          invitationId: "60000000-0000-4000-8000-000000000001",
        }),
      );
    });
    await settle();

    expect(container.querySelector('[data-testid="crew-detail"]')).not.toBeNull();
    expect(container.textContent).not.toContain("Request to join");
  });

  it("holds an invitation preview and action while its private read resolves", async () => {
    state.privateResponses = "deferred";
    await act(async () => {
      root.render(
        createElement(PublicCrewRouteClient, {
          crewId: CREW_A,
          invitationId: "60000000-0000-4000-8000-000000000001",
        }),
      );
    });
    await settle();

    expect(state.deferredPrivate).toHaveLength(1);
    expect(container.textContent).not.toContain("Request to join");
    expect(container.textContent).not.toContain("Join the crew");

    await act(async () => state.deferredPrivate[0]?.(actionResponse(CREW_A)));
    await settle();
    expect(container.querySelector('[data-testid="crew-detail"]')).not.toBeNull();
  });

  it("holds an authenticated public preview while its private read resolves", async () => {
    state.privateResponses = "deferred";
    await renderCrew();
    await settle();

    expect(state.deferredPrivate).toHaveLength(1);
    expect(container.textContent).not.toContain("Request to join");
  });

  it("does not request protected crew state for a truly signed-out reader", async () => {
    state.provider = "signed-out";
    state.providerUserId = null;
    state.providerAuthState = "signed-out";
    state.accountRevision = 2;
    await renderCrew();
    await settle();

    expect(state.actionCalls).not.toContain(`GET /api/social/crews/${CREW_A}`);
    expect(container.textContent).toContain("Request to join");
  });

  it("offers a signed-out reader a retry when the public crew read fails", async () => {
    state.provider = "signed-out";
    state.providerUserId = null;
    state.providerAuthState = "signed-out";
    state.accountRevision = 2;
    state.publicStatus = 503;
    await renderCrew();
    await settle();

    expect(container.textContent).toContain("Could not load this crew.");
    expect(container.textContent).toContain("Try again");
    expect(container.textContent).not.toContain("Your mates, their pints");
  });

  it("asks a signed-out reader to sign in when no public crew exists", async () => {
    state.provider = "signed-out";
    state.providerUserId = null;
    state.providerAuthState = "signed-out";
    state.accountRevision = 2;
    state.publicStatus = 404;
    await renderCrew();
    await settle();

    expect(container.textContent).toContain("Your mates, their pints");
    expect(container.textContent).not.toContain("Could not load this crew.");
  });

  it("shows the public crew when the signed-in reader's identity read fails", async () => {
    state.identityResolved = false;
    state.identityUnavailable = true;
    await renderCrew();
    await settle();

    expect(container.querySelector(".crews__skeletons")).toBeNull();
    expect(container.textContent).toContain("Request to join");
    expect(state.actionCalls).not.toContain(`GET /api/social/crews/${CREW_A}`);
  });

  it("keeps an unavailable reader neutral", async () => {
    state.provider = "signed-out";
    state.providerUserId = null;
    state.providerAuthState = "unavailable";
    state.accountRevision = 2;
    await renderCrew();
    await settle();

    expect(state.actionCalls).not.toContain(`GET /api/social/crews/${CREW_A}`);
    expect(container.textContent).not.toContain("Request to join");
  });

  it("clears private join state when provider account revision changes", async () => {
    state.privateState = "pending";
    await renderCrew();
    await settle();
    expect(container.textContent).toContain("Pending");

    // Clerk account switch: both accounts have no Supabase User ID. The
    // provider-neutral revision is the real account boundary.
    state.providerUserId = "clerk-actor-b";
    state.accountRevision = 2;
    state.privateState = "none";
    await renderCrew();
    await settle();

    expect(container.textContent).not.toContain("Pending");
  });

  it("keeps a Supabase provider identity in the same account revision seam", async () => {
    state.provider = "supabase";
    state.providerUserId = "supabase-actor-a";
    state.accountRevision = 3;
    state.privateState = "member";

    await renderCrew();
    await settle();

    expect(state.actionCalls).toContain(`GET /api/social/crews/${CREW_A}`);
    expect(container.querySelector('[data-testid="crew-detail"]')).not.toBeNull();
  });

  it("discards public and protected 404 bodies", async () => {
    state.publicStatus = 404;
    state.privateStatus = 404;

    await renderCrew();
    await settle();

    expect(responseBody.discardBody).toHaveBeenCalledTimes(2);
  });

  it("discards every non-ok public and protected response body", async () => {
    state.publicStatus = 503;
    state.privateStatus = 503;

    await renderCrew();
    await settle();

    expect(responseBody.discardBody).toHaveBeenCalledTimes(2);
  });

  it("does not retain the previous crew preview while the next crew loads", async () => {
    await renderCrew();
    await settle();
    expect(container.textContent).toContain("Friday in Camden");

    state.publicResponses.set(CREW_B, "deferred");
    await renderCrew({ crewId: CREW_B });

    expect(container.textContent).not.toContain("Friday in Camden");
    expect(container.textContent).not.toContain("Camden Arms");
  });

  it("ignores a delayed join response after navigating to another crew", async () => {
    await renderCrew();
    await settle();

    const ask = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find(
      (button) => button.textContent?.trim() === "Request to join",
    );
    expect(ask).not.toBeUndefined();
    await act(async () => ask?.click());
    expect(state.deferredJoin).toHaveLength(1);

    await renderCrew({ crewId: CREW_B });
    await settle();
    await act(async () => state.deferredJoin[0]?.(Response.json({ code: "requested" })));
    await settle();

    expect(container.textContent).toContain("Saturday in Soho");
    expect(container.textContent).not.toContain("Pending");
  });

  it.each(["signed-out", "handleless"] as const)("preserves an invitation through the %s gate", async (gate) => {
    const invitationId = "60000000-0000-4000-8000-000000000001";
    const share = "a".repeat(32);
    state.providerAuthState = gate === "signed-out" ? "signed-out" : "authenticated";
    if (gate === "signed-out") state.providerUserId = null;
    else state.hasHandle = false;
    state.shared = true;
    await act(async () => root.render(createElement(PublicCrewRouteClient, { crewId: CREW_A, invitationId, share })));
    await settle();
    const ask = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find(
      (button) => button.textContent?.trim() === "Request to join",
    );
    expect(ask).not.toBeUndefined();
    await act(async () => ask?.click());
    const target = new URL(navigation.push.mock.lastCall![0], window.location.origin);
    const returnTo = target.searchParams.get(gate === "signed-out" ? "from" : "returnTo");
    expect(returnTo).toBe(`/social/crews/${CREW_A}?invitation=${invitationId}&share=${share}`);

    window.history.replaceState({}, "", returnTo!);
    state.providerAuthState = "authenticated";
    state.providerUserId = "clerk-actor-a";
    state.hasHandle = true;
    state.accountRevision += 1;
    await act(async () => root.render(createElement(PublicCrewRouteClient, { key: "returned", crewId: CREW_A, invitationId, share })));
    await settle();
    expect(container.querySelector('[data-testid="crew-detail"]')).not.toBeNull();
    expect(state.actionCalls.filter((call) => call.includes("join-requests"))).toHaveLength(0);
  });

  it.each([null, "a".repeat(32)])("replays a join after handle claim with share %s", async (share) => {
    state.hasHandle = false;
    state.shared = Boolean(share);
    await act(async () => root.render(createElement(PublicCrewRouteClient, { crewId: CREW_A, invitationId: null, share })));
    await settle();
    const ask = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find(
      (button) => button.textContent?.trim() === "Request to join",
    );
    expect(ask).not.toBeUndefined();
    await act(async () => ask?.click());

    const returnTo = `/social/crews/${CREW_A}?there=1${share ? `&share=${share}` : ""}`;
    expect(navigation.push).toHaveBeenCalledWith(`/u/you?returnTo=${encodeURIComponent(returnTo)}`);
    expect(state.actionCalls).toHaveLength(0);
    window.history.replaceState({}, "", returnTo);
    state.hasHandle = true;
    state.accountRevision += 1;
    await act(async () => root.render(createElement(PublicCrewRouteClient, { key: "claimed", crewId: CREW_A, invitationId: null, share })));
    await settle();
    expect(state.actionCalls.filter((call) => call === `POST /api/social/crews/${CREW_A}/join-requests${share ? `?share=${share}` : ""}`)).toHaveLength(1);
    expect(window.location.search).not.toContain("there");
    await act(async () => state.deferredJoin[0]?.(Response.json({ code: "requested", replayed: false })));
    expect(container.textContent).toContain("Pending");
  });

  it("opens the email door only after I'll be there", async () => {
    state.providerAuthState = "signed-out";
    state.stillTrue = { saidYes: 0, markedHere: 0, listedPint: null };
    await renderCrew();
    await settle();

    const there = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find(
      (button) => button.textContent?.trim() === "I'll be there",
    );
    expect(there).not.toBeUndefined();
    expect(state.actionCalls.filter((call) => call.startsWith("POST"))).toHaveLength(0);
    await act(async () => there?.click());

    expect(navigation.push).toHaveBeenCalledWith(
      `/login?mode=signin&from=${encodeURIComponent(`/social/crews/${CREW_A}?there=1`)}`,
    );
    expect(state.actionCalls.filter((call) => call.includes("join-requests"))).toHaveLength(0);
  });

  it("refreshes public facts when a signed-in person taps I'll be there", async () => {
    state.stillTrue = { saidYes: 0, markedHere: 0, listedPint: null };
    await renderCrew();
    expect(container.textContent).toContain("Nobody has said yes yet.");

    const there = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find(
      (button) => button.textContent?.trim() === "I'll be there",
    );
    expect(there).not.toBeUndefined();
    await act(async () => there?.click());
    expect(state.actionCalls.filter((call) => call === `POST /api/social/crews/${CREW_A}/join-requests`)).toHaveLength(1);
    expect(navigation.push).not.toHaveBeenCalled();
    state.publicResponses.set(CREW_A, "deferred");
    await act(async () => state.deferredJoin[0]?.(Response.json({ code: "requested", replayed: false })));
    expect(container.textContent).not.toContain("Nobody has said yes yet.");
    expect(state.deferredPublic.get(CREW_A)).toHaveLength(1);

    state.stillTrue = { saidYes: 1, markedHere: 0, listedPint: null };
    await act(async () => state.deferredPublic.get(CREW_A)?.[0]?.(publicResponse(CREW_A)));
    expect(container.textContent).toContain("Pending");
    expect(container.textContent).toContain("1 said yes.");
    expect(container.textContent).not.toContain("Nobody has said yes yet.");
  });

  it("refreshes public facts after joining once on return from the email door", async () => {
    state.stillTrue = { saidYes: 0, markedHere: 0, listedPint: null };
    markDoorTaken(localStorage, stillTrueDoorKey(CREW_A), Date.now());
    window.history.replaceState({}, "", `/social/crews/${CREW_A}?there=1`);
    await renderCrew();

    expect(state.actionCalls.filter((call) => call === `POST /api/social/crews/${CREW_A}/join-requests`)).toHaveLength(1);
    expect(window.location.search).not.toContain("there");
    expect(localStorage.getItem(stillTrueDoorKey(CREW_A) ?? "")).toBeNull();
    state.stillTrue = { saidYes: 1, markedHere: 0, listedPint: null };
    await act(async () => state.deferredJoin[0]?.(Response.json({ code: "requested", replayed: false })));

    expect(container.textContent).toContain("Pending");
    expect(container.textContent).toContain("1 said yes.");
    expect(container.textContent).not.toContain("Nobody has said yes yet.");
    expect(state.publicCalls.filter((url) => url.endsWith(`/${CREW_A}/public`))).toHaveLength(2);
    expect(state.actionCalls.filter((call) => call === `POST /api/social/crews/${CREW_A}/join-requests`)).toHaveLength(1);
  });

  it("retains a pending join through handle claim", async () => {
    state.hasHandle = false;
    markDoorTaken(localStorage, stillTrueDoorKey(CREW_A), Date.now());
    window.history.replaceState({}, "", `/social/crews/${CREW_A}?there=1`);
    await renderCrew();
    await settle();

    expect(navigation.push).toHaveBeenCalledWith(`/u/you?returnTo=${encodeURIComponent(`/social/crews/${CREW_A}?there=1`)}`);
    expect(localStorage.getItem(stillTrueDoorKey(CREW_A) ?? "")).not.toBeNull();
    expect(state.actionCalls.filter((call) => call.includes("join-requests"))).toHaveLength(0);
  });

  it("sends nothing for a shared return link this device never tapped", async () => {
    state.stillTrue = { saidYes: 1, markedHere: 0, listedPint: null };
    markDoorTaken(localStorage, stillTrueDoorKey(CREW_B), Date.now());
    window.history.replaceState({}, "", `/social/crews/${CREW_A}?there=1`);
    await renderCrew();
    await settle();

    expect(state.actionCalls.filter((call) => call.includes("join-requests"))).toHaveLength(0);
  });
});
