// @vitest-environment jsdom
import { act, createElement, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({ token: "member", owner: "owner", read: vi.fn(), claim: vi.fn(), mark: vi.fn() }));
vi.mock("@/components/auth/authContext", () => ({ useAuth: () => ({ user: { id: fixture.owner }, accountRevision: 1 }) }));
vi.mock("@/lib/planSessionCapability", () => ({
  PLAN_SESSION_RESTORE_TIMEOUT_MS: 5_000,
  fetchPlanSeat: fixture.read,
  planCapabilityEvent: () => "capability",
  readPlanCapabilitySnapshot: () => `${fixture.token}|1|host`,
  parsePlanCapabilitySnapshot: (snapshot: string) => ({ token: snapshot.split("|")[0], role: fixture.token ? "host" : null }),
}));
vi.mock("next/dynamic", () => ({ default: () => () => null }));
vi.mock("@/components/plan/ActivePlanMarker", () => ({
  PlanAccountClaim: () => { useEffect(() => { fixture.claim(); }, []); return null; },
  PlanActiveMark: () => { useEffect(() => { fixture.mark(); }, []); return null; },
}));
import PlanMemberNight from "@/components/plan/PlanMemberNight";
import { MemberPlanProvider, useMemberPlanForShare } from "@/components/plan/useMemberPlanForShare";
import { readPlanMember, rereadPlanMember, resetPlanMemberReadsForTests, watchPlanMember } from "@/lib/planMemberRead";
import { useAccountScopedState } from "@/components/plan/usePlanMemberRead";
import { setProviderAuthState, setProviderIdentity } from "@/lib/authProviderRevision";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const plan = { plan: { id: "plan", startTime: "2026-12-12T20:00:00Z", title: "Night", createdAt: "" }, stops: [], context: null, actions: [], ending: null };
function ShareProbe() { const value = useMemberPlanForShare("plan", fixture.token, `${fixture.owner}:1`); return createElement("span", null, value?.plan.startTime ?? "waiting"); }
let cleanup: (() => Promise<void>) | undefined;
afterEach(async () => { await cleanup?.(); cleanup = undefined; fixture.token = "member"; fixture.owner = "owner"; vi.clearAllMocks(); vi.useRealTimers(); });
async function mount() {
  const host = document.createElement("div"); document.body.append(host); const root = createRoot(host);
  cleanup = async () => { await act(async () => root.unmount()); host.remove(); };
  await act(async () => { root.render(createElement(MemberPlanProvider, { planId: "plan" }, createElement(PlanMemberNight, { planId: "plan", title: "Night", completed: true }), createElement(ShareProbe))); });
  return host;
}

it.each([
  ["an unavailable answer", () => new Response(null, { status: 503 })],
  ["the preview a failed seat lookup serves", () => Response.json({ visibility: "preview" })],
])("recovers from %s on reconnect and marks the plan", async (_name, first) => {
  vi.useFakeTimers();
  fixture.read.mockResolvedValueOnce(first()).mockResolvedValueOnce(Response.json(plan));
  const host = await mount();
  expect(fixture.mark).not.toHaveBeenCalled();
  await act(async () => { window.dispatchEvent(new Event("online")); await vi.advanceTimersByTimeAsync(150); });
  expect(fixture.read).toHaveBeenCalledTimes(2);
  expect(fixture.claim).toHaveBeenCalledTimes(1);
  expect(fixture.mark).toHaveBeenCalledTimes(1);
  expect(host.textContent).toContain(plan.plan.startTime);
});

it("withdraws the shared night when a crew poll returns the public preview", async () => {
  fixture.read.mockResolvedValueOnce(Response.json(plan))
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ visibility: "preview" }));
  const host = await mount();
  await act(async () => { await rereadPlanMember("plan"); });
  expect(host.textContent).toContain(plan.plan.startTime);
  await act(async () => { await rereadPlanMember("plan"); });
  expect(host.textContent).toBe("waiting");
  expect(fixture.read).toHaveBeenCalledTimes(3);
});

it("clears a member's last check-in on a refused refresh, but keeps it through a signal loss", async () => {
  fixture.read.mockResolvedValueOnce(Response.json(plan))
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(new Response(null, { status: 403 }));
  let remember!: (value: string) => void;
  function Card() {
    const [value, set] = useAccountScopedState<string>();
    useEffect(() => { remember = set; }, [set]);
    return createElement("span", null, value);
  }
  const host = document.createElement("div");
  const root = createRoot(host);
  cleanup = async () => { await act(async () => root.unmount()); };
  await act(async () => root.render(createElement(MemberPlanProvider, { planId: "plan" }, createElement(Card))));
  await act(async () => remember("The Harp"));
  await act(async () => { await rereadPlanMember("plan"); });
  expect(host.textContent).toBe("The Harp");
  await act(async () => { await rereadPlanMember("plan"); });
  expect(host.textContent).toBe("");
});

it("gives the surfaces of an overtaken first read the newer answer", async () => {
  const newer = { ...plan, plan: { ...plan.plan, title: "Newer" } };
  let first!: (response: Response) => void;
  fixture.read.mockImplementationOnce(() => new Promise<Response>(resolve => { first = resolve; }))
    .mockResolvedValueOnce(Response.json(newer));
  const stop = watchPlanMember("plan");
  cleanup = async () => { stop(); resetPlanMemberReadsForTests(); };
  const shared = readPlanMember("plan");
  await Promise.resolve();
  expect(await rereadPlanMember("plan")).toEqual({ state: "received", body: newer });
  first(Response.json(plan));
  expect(await shared).toEqual({ state: "received", body: newer });
  expect(fixture.read).toHaveBeenCalledTimes(2);
});

it("never reads or marks a Plan for an anonymous visitor", async () => {
  fixture.token = "";
  await mount();
  expect(fixture.read).not.toHaveBeenCalled();
  expect(fixture.mark).not.toHaveBeenCalled();
});

it("does not show a late read after the account changes", async () => {
  let first!: (response: Response) => void;
  fixture.read.mockImplementationOnce(() => new Promise<Response>(resolve => { first = resolve; }))
    .mockResolvedValueOnce(new Response(null, { status: 403 }));
  const host = document.createElement("div"); document.body.append(host); const root = createRoot(host);
  cleanup = async () => { await act(async () => root.unmount()); host.remove(); };
  const render = () => createElement(MemberPlanProvider, { planId: "plan" }, createElement(ShareProbe));
  await act(async () => root.render(render()));
  // The app changes the account at the provider boundary before any surface renders the next one.
  fixture.owner = "other";
  await act(async () => { setProviderIdentity("supabase", "other"); root.render(render()); });
  await act(async () => first(Response.json(plan)));
  expect(host.textContent).toBe("waiting");
  expect(fixture.read).toHaveBeenCalledTimes(2);
});

it("drops member state held by the previous account until the next account's own read lands", async () => {
  const hold: { current?: (value: string | null) => void } = {};
  function Held() { const [value, set] = useAccountScopedState<string>(); useEffect(() => { hold.current = set; }, [set]); return createElement("span", null, value ?? "nothing"); }
  const host = document.createElement("div"); document.body.append(host); const root = createRoot(host);
  cleanup = async () => { await act(async () => root.unmount()); host.remove(); };
  act(() => { setProviderIdentity("supabase", "account-a"); });
  await act(async () => { root.render(createElement(Held)); });
  await act(async () => { hold.current!("A's route"); });
  expect(host.textContent).toBe("A's route");
  act(() => { setProviderIdentity("supabase", "account-b"); });
  expect(host.textContent).toBe("nothing");
  await act(async () => { hold.current!("B's route"); });
  expect(host.textContent).toBe("B's route");
  act(() => { setProviderIdentity("supabase", null); setProviderAuthState("supabase", "signed-out"); });
  expect(host.textContent).toBe("nothing");
});
