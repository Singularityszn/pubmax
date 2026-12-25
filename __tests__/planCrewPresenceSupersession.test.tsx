// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const viewer = vi.hoisted(() => ({
  id: "11111111-1111-4111-8111-111111111111",
  reload: async () => {},
}));

// Same auth-provider and unrelated side-effect boundaries as the existing
// PlanCrew mounted suites. Capability events and recovery helpers stay real.
vi.mock("@/components/auth/AuthProvider", () => ({
  useAuth: () => ({
    user: viewer.id ? { id: viewer.id } : null,
    session: { access_token: "fixture-account-token" }, identityResolved: true,
  }),
}));
vi.mock("@/lib/authClient", () => ({ getAccessToken: async () => "fixture-account-token" }));
vi.mock("@/lib/analytics", () => ({ trackEvent: vi.fn(), trackMeaningfulCoreAction: vi.fn() }));
vi.mock("@/lib/authRedirect", () => ({ subscribeToAuthFragmentRestored: () => () => {} }));
vi.mock("@/lib/crewRealtime", () => ({ subscribeToPlanCrew: (_id: string, reload: () => Promise<void>) => { viewer.reload = reload; return () => {}; } }));
vi.mock("@/lib/identityNudge", () => ({ isIdentityNudgePending: () => false, recordPlanNudgeTrigger: vi.fn() }));
vi.mock("@/lib/webPushPrompt", () => ({ recordWebPushHighIntentAction: vi.fn() }));

import { setProviderIdentity } from "@/lib/authProviderRevision";
import { bindDeviceAccountOwner, DEVICE_ACCOUNT_OWNER_KEY } from "@/lib/deviceAccountIdentity";
import { readLastCrew, rememberLastCrew } from "@/lib/lastCrew";
import PlanCrew from "@/components/plan/PlanCrew";
import { clearPlanMemberProjectionRead } from "@/components/plan/usePlanMemberRead";
import { clearPlanCapability, PLAN_HTTP_ONLY_SESSION, writePlanCapability } from "@/lib/planSessionCapability";
import { publishAuthActionState } from "@/lib/authedFetch";

const PLAN = "6ab5ca40-836b-4970-9477-d1779fdd31ab";
const MEMBER = { token: PLAN_HTTP_ONLY_SESSION, role: "host" as const, collaborationAuthorized: true };
let root: Root;
let host: HTMLDivElement;
let finishFirst: (response: Response) => void;
let serverStatus: string;
let requests: Array<{ path: string; method: string; body: unknown }>;
const crew = (status = "in") => ({ crew: [{ id: "crew-host", name: "Sam", status }] });

beforeEach(() => {
  viewer.id = "11111111-1111-4111-8111-111111111111";
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  sessionStorage.clear(); localStorage.clear();
  clearPlanMemberProjectionRead(PLAN);
  clearPlanCapability(PLAN);
  publishAuthActionState({ status: "signed-in", identityResolved: true });
  window.history.replaceState(null, "", `/plan/${PLAN}`);
  requests = [];
  serverStatus = "in";
  const firstPresence = new Promise<Response>((resolve) => { finishFirst = resolve; });
  vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const request = input instanceof Request ? input : null;
    const path = new URL(request?.url ?? String(input), window.location.origin).pathname;
    const method = init?.method ?? request?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) as unknown : null;
    requests.push({ path, method, body });
    if (path === `/api/plans/${PLAN}/presence` && method === "POST") {
      serverStatus = (body as { status: string }).status;
      const count = requests.filter((row) => row.path === path && row.method === "POST").length;
      return count === 1 ? firstPresence : Promise.resolve(Response.json(crew(serverStatus)));
    }
    if (path === `/api/plans/${PLAN}/session`) {
      // If stale code clears the newer marker, the real restore helper will
      // read inactive and attempt a signed-in PATCH. Observe that public seam.
      return Promise.resolve(Response.json(method === "PATCH"
        ? { active: true, role: "host", collaborationAuthorized: true } : { active: false }));
    }
    if (path === `/api/plans/${PLAN}` && method === "GET") return Promise.resolve(Response.json(crew(serverStatus)));
    return Promise.reject(new Error("Unexpected fixture endpoint"));
  }));
  writePlanCapability(PLAN, MEMBER);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});

afterEach(async () => {
  finishFirst(Response.json({ error: "Fixture closed", code: "FIXTURE_CLOSED", retryable: false }, { status: 503 }));
  await act(async () => root.unmount());
  host.remove();
  clearPlanCapability(PLAN); clearPlanMemberProjectionRead(PLAN);
  publishAuthActionState({ status: "signed-out", identityResolved: true });
  window.history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
});

function statusButton(): HTMLButtonElement {
  const button = [...host.querySelectorAll<HTMLButtonElement>('button')]
    .find((node) => node.textContent?.trim() === "On the way");
  if (!button) throw new Error("The member status control is missing");
  return button;
}
async function settled(check: () => void) {
  await vi.waitFor(async () => { await act(async () => {}); check(); }, { timeout: 5_000 });
}

it.each(["host", "guest"] as const)("keeps the crew for another Plan only for the host (%s)", async (role) => {
  const owner = "11111111-1111-4111-8111-111111111111";
  setProviderIdentity("supabase", owner);
  try {
    bindDeviceAccountOwner(owner, localStorage, sessionStorage);
    writePlanCapability(PLAN, { ...MEMBER, role });
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({
      crew: [...crew().crew, { id: "guest", name: "Alex", status: "in" }],
    }));
    await act(async () => root.render(createElement(PlanCrew, { planId: PLAN, hostName: "Sam" })));
    await settled(() => expect(host.textContent).toContain("Alex"));
    if (role === "host") expect(readLastCrew()?.names).toEqual(["Sam", "Alex"]);
    else expect(readLastCrew()).toBeNull();
  } finally {
    await act(async () => { setProviderIdentity("supabase", null); });
  }
});

function privateCrew(name: string) {
  return Response.json({ crew: [...crew().crew, { id: "guest", name, status: "in" }] });
}

it.each(["account", "seat", "replacement", "preview", "refusal"] as const)("hides a mounted roster on a change to %s", async (change) => {
  vi.mocked(fetch).mockResolvedValueOnce(privateCrew("Alex"));
  const show = () => root.render(createElement(PlanCrew, { planId: PLAN, hostName: "Sam" }));
  await act(async () => show());
  await settled(() => expect(host.textContent).toContain("Alex"));
  vi.mocked(fetch).mockImplementation(async () => change === "refusal" ? new Response(null, { status: 403 }) : Response.json({ visibility: "preview" }));
  await act(async () => {
    if (change === "account") {
      viewer.id = "next-account";
      show();
    } else if (change === "seat") {
      writePlanCapability(PLAN, { ...MEMBER, role: "guest" });
    } else if (change === "replacement") {
      clearPlanCapability(PLAN);
      writePlanCapability(PLAN, MEMBER);
    } else {
      await viewer.reload();
    }
  });
  expect(host.textContent).not.toContain("Alex");
});

it.each([
  [200, 503, true],
  [200, 403, false],
  [403, 503, false],
] as const)("honours a delayed %i after a later %i for the same seat", async (first, next, visible) => {
  vi.mocked(fetch).mockResolvedValueOnce(privateCrew("Jo"));
  await act(async () => root.render(createElement(PlanCrew, { planId: PLAN, hostName: "Sam" })));
  await settled(() => expect(host.textContent).toContain("Jo"));
  const slow = Promise.withResolvers<Response>();
  vi.mocked(fetch).mockReturnValueOnce(slow.promise).mockResolvedValueOnce(new Response(null, { status: next }));
  const pending = viewer.reload();
  await act(async () => viewer.reload());
  await act(async () => {
    slow.resolve(first === 200 ? privateCrew("Alex") : new Response(null, { status: first }));
    await pending;
  });
  expect(host.textContent).not.toContain("Jo");
  expect(host.textContent?.includes("Alex")).toBe(visible);
});

it.each(["unmount", "refresh", "another tab signing in", "signing back in"] as const)("ignores a late crew response after %s", async (change) => {
  setProviderIdentity("supabase", viewer.id);
  try {
    bindDeviceAccountOwner(viewer.id, localStorage, sessionStorage);
    writePlanCapability(PLAN, MEMBER);
    await act(async () => root.render(createElement(PlanCrew, { planId: PLAN, hostName: "Sam" })));
    await settled(() => expect(statusButton().disabled).toBe(false));
    const late = Promise.withResolvers<Response>();
    const started = Promise.withResolvers<void>();
    vi.mocked(fetch).mockImplementationOnce(() => { started.resolve(); return late.promise; });
    const first = viewer.reload();
    await started.promise;
    if (change === "another tab signing in") {
      localStorage.setItem(DEVICE_ACCOUNT_OWNER_KEY, "another-host");
    } else if (change === "signing back in") {
      setProviderIdentity("supabase", null);
      setProviderIdentity("supabase", viewer.id);
    } else if (change === "unmount") {
      await act(async () => root.render(null));
      rememberLastCrew(["Sam", "Jo"], "another-plan", viewer.id);
    } else {
      vi.mocked(fetch).mockResolvedValueOnce(privateCrew("Jo"));
      await act(async () => viewer.reload());
    }
    await act(async () => { late.resolve(privateCrew("Alex")); await first; });
    if (change === "another tab signing in") localStorage.setItem(DEVICE_ACCOUNT_OWNER_KEY, viewer.id);
    if (change === "refresh" || change === "unmount") expect(readLastCrew()?.names).toEqual(["Sam", "Jo"]);
    else expect(readLastCrew()).toBeNull();
    expect(host.textContent).not.toContain("Alex");
  } finally {
    await act(async () => { setProviderIdentity("supabase", null); });
  }
});
