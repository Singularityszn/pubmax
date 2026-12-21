import { afterEach, describe, expect, it, vi } from "vitest";
import { readEarlierPlans, readOnboardingAlternative, recoverOnboardingSwitch, switchOnboardingPlan } from "@/lib/planOnboardingRecoveryStorage";
import { planEarlierKey, PLAN_DRAFT_KEY, PLAN_INTAKE_STORAGE_KEY, PLAN_ONBOARDING_ALTERNATIVE_KEY, PLAN_DRAFT_V2_KEY, PLAN_ROUTE_DRAFT_KEY, PLAN_ROUTE_DRAFT_V2_KEY } from "@/lib/planDraftStorage";
import { PLANNING_INTENT_STORAGE_KEY } from "@/lib/planStorageKeys";
import { bindDeviceAccountOwner, clearDeviceAccountSessionArtifacts, DEVICE_ACCOUNT_OWNER_KEY } from "@/lib/deviceAccountIdentity";
import { writePlanDraftEnvelope } from "@/lib/planDraft";
import { keepPlanAtHeaderSignIn } from "@/lib/planHeaderSignIn";
import { holdGuestPlanForLink, holdGuestPlanForTabSignIn, keepGuestPlanForSignIn, showTabPlan } from "@/lib/planSignIn";
import { noteLinkSignIn, noteTabAttempt, noteTabSignIn } from "@/lib/guestPlanProof";
import { transitionPlanRecovery, type OnboardingAlternative } from "@/lib/planOnboardingRecovery";

function storage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() { return values.size; },
    key: (index) => [...values.keys()][index] ?? null,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => void values.set(key, value),
    removeItem: (key) => void values.delete(key),
    clear: () => values.clear(),
  };
}

describe("switching onboarding plans", () => {
  it.each([undefined, 2])("preserves version %s candidates without guessing request ownership", (version) => {
    const session = storage();
    const local = storage();
    const records = { session: { [PLAN_DRAFT_KEY]: "old private plan", [PLAN_DRAFT_V2_KEY]: null, [PLANNING_INTENT_STORAGE_KEY]: null }, local: { [PLAN_INTAKE_STORAGE_KEY]: null, [PLAN_ROUTE_DRAFT_KEY]: null, [PLAN_ROUTE_DRAFT_V2_KEY]: null } };
    session.setItem(PLAN_ONBOARDING_ALTERNATIVE_KEY, JSON.stringify({ version, phase: version === 2 ? "ready" : undefined, owner: "a", active: "new", requestId: "unproven prior request", other: records }));
    session.setItem(PLAN_DRAFT_KEY, "current plan");
    expect(readOnboardingAlternative(session, "a")).toMatchObject({ requestId: null, currentRequestId: null, otherRequestId: null });
    expect(switchOnboardingPlan(session, local, "b", "Camden", true)).toBe(false);
    expect(switchOnboardingPlan(session, local, "a", "Camden", true)).toBe(true);
    const recovered = readOnboardingAlternative(session, "a");
    expect(recovered?.requestId).toBe("Camden");
    expect(recovered?.other.session[PLAN_DRAFT_KEY]).toBe("current plan");
    expect(recovered?.archived[0]?.records.session[PLAN_DRAFT_KEY]).toBe("old private plan");
  });

  it("refuses an incomplete saved candidate without changing current records", () => {
    const session = storage();
    const local = storage();
    session.setItem(PLAN_DRAFT_KEY, "current request");
    local.setItem(PLAN_INTAKE_STORAGE_KEY, "current access");
    session.setItem(PLAN_ONBOARDING_ALTERNATIVE_KEY, JSON.stringify({ owner: null, active: "new", other: { session: {}, local: {} } }));
    expect(switchOnboardingPlan(session, local, null)).toBe(false);
    expect(session.getItem(PLAN_DRAFT_KEY)).toBe("current request");
    expect(local.getItem(PLAN_INTAKE_STORAGE_KEY)).toBe("current access");
  });
  it("defers a conflicting switch, refuses recovery, and returns it to review without dropping candidates", () => {
    const before = { session: { draft: "before" }, local: { intake: "before" } };
    const target = { session: { draft: "target" }, local: { intake: "target" } };
    const ready: OnboardingAlternative = { phase: "ready", owner: null, requestId: "Soho", currentRequestId: null, otherRequestId: "Soho", other: target, archived: [] };
    const switched = transitionPlanRecovery(ready, { type: "switch", current: before, empty: target, requestId: "Soho", fresh: false });
    expect(switched.state.phase).toBe("pending");
    const changed = { session: { draft: "before" }, local: { intake: "another tab" } };
    const refused = transitionPlanRecovery(switched.state, { type: "recover", current: changed, finish: true });
    expect(refused.state).toBe(switched.state);
    expect(refused.effect).toBeNull();
    const deferred = transitionPlanRecovery(switched.state, { type: "defer" });
    expect(deferred.state).toMatchObject({ phase: "deferred", before, target });
    expect(transitionPlanRecovery(deferred.state, { type: "recover", current: before, finish: false }).state).toBe(deferred.state);
    const reviewed = transitionPlanRecovery(deferred.state, { type: "review" });
    expect(reviewed.state).toMatchObject({ phase: "pending", before, target });
    expect(transitionPlanRecovery(reviewed.state, { type: "recover", current: before, finish: false }).effect).toMatchObject({ type: "replace", target: before, completed: ready });
  });

  it("requests effects only for valid state transitions", () => {
    const a = { session: { draft: "A" }, local: {} };
    const b = { session: { draft: "B" }, local: {} };
    const empty = { session: { draft: null }, local: {} };
    const ready: OnboardingAlternative = { phase: "ready", owner: "a", requestId: "Soho £6", currentRequestId: "Soho £6", otherRequestId: null, other: a, archived: [] };
    const fresh = transitionPlanRecovery(ready, { type: "switch", current: b, empty, requestId: "Camden £5", fresh: true });
    expect(fresh.effect).toMatchObject({ type: "replace", target: empty, completed: { phase: "ready", requestId: "Camden £5", other: b, archived: [{ records: a }] } });
    const finished = transitionPlanRecovery(fresh.state, { type: "recover", current: b, finish: true });
    expect(finished.effect).toMatchObject({ type: "replace", target: empty });
    for (const event of [{ type: "defer" }, { type: "review" }, { type: "recover", current: b, finish: true }] as const) {
      const refused = transitionPlanRecovery(ready, event);
      expect(refused.state).toBe(ready);
      expect(refused.effect).toBeNull();
    }
    const missing = transitionPlanRecovery(ready, { type: "switch", current: b, empty, requestId: null, fresh: false, archiveIndex: 0 });
    expect(missing.state).toBe(ready);
    expect(missing.effect).toBeNull();
  });
  it("removes the former account's alternative on tab departure while another tab keeps its plan", () => {
    const local = storage();
    const formerTab = storage();
    const currentTab = storage();
    formerTab.setItem(PLAN_DRAFT_KEY, "account A private request");
    expect(switchOnboardingPlan(formerTab, local, "account-a")).toBe(true);
    currentTab.setItem(PLAN_DRAFT_KEY, "account B private request");
    expect(switchOnboardingPlan(currentTab, local, "account-b")).toBe(true);
    local.setItem(PLAN_INTAKE_STORAGE_KEY, "account B current shared plan");

    clearDeviceAccountSessionArtifacts(formerTab);

    expect(readOnboardingAlternative(formerTab, "account-a")).toBeNull();
    expect(readOnboardingAlternative(formerTab, "account-b")).toBeNull();
    expect(readOnboardingAlternative(currentTab, "account-b")?.other.session[PLAN_DRAFT_KEY]).toBe("account B private request");
    expect(local.getItem(PLAN_INTAKE_STORAGE_KEY)).toBe("account B current shared plan");
    formerTab.setItem(PLAN_DRAFT_KEY, "account B new request");
    expect(switchOnboardingPlan(formerTab, local, "account-b")).toBe(true);
    expect(readOnboardingAlternative(formerTab, "account-b")?.other.session[PLAN_DRAFT_KEY]).toBe("account B new request");
  });

  it("clears a guest alternative when a new account takes ownership, while a same-account refresh preserves it", () => {
    const session = storage();
    const local = storage();
    session.setItem(PLAN_DRAFT_KEY, "guest private request");
    expect(switchOnboardingPlan(session, local, null)).toBe(true);
    expect(bindDeviceAccountOwner("account-b", local, session)).toBe(true);
    expect(readOnboardingAlternative(session, null)).toBeNull();
    expect(readOnboardingAlternative(session, "account-b")).toBeNull();
    session.setItem(PLAN_DRAFT_KEY, "account B request");
    expect(switchOnboardingPlan(session, local, "account-b")).toBe(true);
    expect(local.getItem(DEVICE_ACCOUNT_OWNER_KEY)).toBe("account-b");
    expect(bindDeviceAccountOwner("account-b", local, session)).toBe(false);
    expect(readOnboardingAlternative(session, "account-b")?.other.session[PLAN_DRAFT_KEY]).toBe("account B request");
  });
  it("retains both requests and scopes recovery to the account", () => {
    const session = storage();
    const local = storage();
    session.setItem(PLAN_DRAFT_KEY, "old pub and step-free");
    local.setItem(PLAN_INTAKE_STORAGE_KEY, "old budget");
    expect(switchOnboardingPlan(session, local, "account-a")).toBe(true);
    expect(readOnboardingAlternative(session, "account-b")).toBeNull();
    session.setItem(PLAN_DRAFT_KEY, "new Soho request");
    local.setItem(PLAN_INTAKE_STORAGE_KEY, "new budget");
    expect(switchOnboardingPlan(session, local, "account-a")).toBe(true);
    expect(session.getItem(PLAN_DRAFT_KEY)).toBe("old pub and step-free");
    expect(local.getItem(PLAN_INTAKE_STORAGE_KEY)).toBe("old budget");
    expect(switchOnboardingPlan(session, local, "account-a")).toBe(true);
    expect(session.getItem(PLAN_DRAFT_KEY)).toBe("new Soho request");
    expect(local.getItem(PLAN_INTAKE_STORAGE_KEY)).toBe("new budget");
  });

  it("retains both sides if a storage failure also prevents rollback", () => {
    const session = storage();
    const local = storage();
    session.setItem(PLAN_DRAFT_KEY, "old plan");
    local.setItem(PLAN_INTAKE_STORAGE_KEY, "old access need");
    expect(switchOnboardingPlan(session, local, null)).toBe(true);
    session.setItem(PLAN_DRAFT_KEY, "new plan");
    local.setItem(PLAN_INTAKE_STORAGE_KEY, "new budget");
    const blocked = { ...local, removeItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } } as Storage;
    expect(switchOnboardingPlan(session, blocked, null)).toBe(false);
    expect(readOnboardingAlternative(session, null)?.phase).toBe("pending");
    expect(recoverOnboardingSwitch(session, local, null, false)).toBe(true);
    expect(session.getItem(PLAN_DRAFT_KEY)).toBe("new plan");
    expect(local.getItem(PLAN_INTAKE_STORAGE_KEY)).toBe("new budget");
    expect(switchOnboardingPlan(session, local, null)).toBe(true);
    expect(session.getItem(PLAN_DRAFT_KEY)).toBe("old plan");
    expect(local.getItem(PLAN_INTAKE_STORAGE_KEY)).toBe("old access need");
  });

  it("does not overwrite another tab's edit during a switch or recovery", () => {
    const session = storage();
    const local = storage();
    session.setItem(PLAN_DRAFT_KEY, "old plan");
    local.setItem(PLAN_INTAKE_STORAGE_KEY, "old access need");
    const racingSession = {
      ...session,
      removeItem: (key: string) => {
        session.removeItem(key);
        if (key === PLAN_DRAFT_KEY) local.setItem(PLAN_INTAKE_STORAGE_KEY, "other tab edit");
      },
    } as Storage;
    expect(switchOnboardingPlan(racingSession, local, null)).toBe(false);
    expect(local.getItem(PLAN_INTAKE_STORAGE_KEY)).toBe("other tab edit");
    expect(readOnboardingAlternative(session, null)?.phase).toBe("pending");
    expect(recoverOnboardingSwitch(session, local, null, false)).toBe(false);
    expect(local.getItem(PLAN_INTAKE_STORAGE_KEY)).toBe("other tab edit");
  });

  const planOf = (session: Storage, title: string) => writePlanDraftEnvelope({ title, creatorName: "", startTime: "", conciergeQuery: title, stops: [{ key: 1, venueId: title, venueName: title }] }, "manual", session);
  const earlier = (local: Storage, owner: string | null) => {
    const kept = readEarlierPlans(local, owner);
    return kept ? [kept.other, ...kept.archived.map(({ records }) => records)].map(({ session }) => JSON.parse(session[PLAN_DRAFT_V2_KEY]!).draft.title) : [];
  };

  it("keeps the earlier plans of every tab on the device, each owner's apart", () => {
    const local = storage();
    for (const title of ["Soho", "Camden"]) {
      const tab = storage();
      planOf(tab, title);
      expect(switchOnboardingPlan(tab, local, "account-a", "a new request", true)).toBe(true);
    }
    expect(earlier(local, "account-a")).toEqual(["Camden", "Soho"]);
    expect(earlier(local, "account-b")).toEqual([]);

    const newTab = storage();
    planOf(newTab, "Hackney");
    expect(switchOnboardingPlan(newTab, local, "account-a")).toBe(true);
    expect(newTab.getItem(PLAN_DRAFT_V2_KEY)).toContain("Camden");
    expect(earlier(local, "account-a")).toEqual(["Hackney", "Soho"]);

    bindDeviceAccountOwner("account-a", local, newTab);
    bindDeviceAccountOwner("account-b", local, newTab);
    expect(local.getItem(planEarlierKey("account-a"))).toBeNull();
  });

  it.each([[true, null], [true, "account-a"], [false, null], [false, "account-a"]])("gives a guest's earlier plan to an account only when the guest signed in here (%s, device of %s)", (guest, deviceOwner) => {
    const local = storage();
    if (deviceOwner) local.setItem(DEVICE_ACCOUNT_OWNER_KEY, deviceOwner);
    const closed = storage();
    planOf(closed, "Soho");
    expect(switchOnboardingPlan(closed, local, null, "a new request", true)).toBe(true);
    const tab = storage();
    planOf(tab, "Camden");
    if (guest) {
      keepGuestPlanForSignIn(local, tab);
      noteTabSignIn(tab, `h.${btoa(JSON.stringify({ sub: "account-a" }))}.s`);
    }
    bindDeviceAccountOwner("account-a", local, tab);
    expect(earlier(local, "account-a")).toEqual(guest ? ["Soho"] : []);
    expect(local.getItem(planEarlierKey(null))).toBeNull();
  });

  const HOUR = 60 * 60_000;
  const token = (userId: string) => `h.${btoa(JSON.stringify({ sub: userId }))}.s`;
  /** A guest's tab that closed left Soho on the device. A new tab is empty, and its header opens sign-in. */
  function emptyPlanner(deviceOwner: string | null = null) {
    const local = storage();
    if (deviceOwner) local.setItem(DEVICE_ACCOUNT_OWNER_KEY, deviceOwner);
    const closed = storage();
    planOf(closed, "Soho");
    switchOnboardingPlan(closed, local, null, "a new request", true);
    const tab = storage();
    vi.stubGlobal("window", { localStorage: local, sessionStorage: tab });
    keepPlanAtHeaderSignIn("/plan");
    return { local, tab };
  }
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ["the account of that link", "account-a", "guest-link", HOUR, null, ["Soho"]],
    ["the account that used this device before", "account-a", "guest-link", HOUR, "account-a", ["Soho"]],
    ["another account on a device of the first", "account-b", "guest-link", HOUR, "account-a", []],
    ["an account that came through another link", "account-b", "another-link", HOUR, null, []],
    ["an account after the hour of the link", "account-a", "guest-link", -1, null, []],
  ])("an emailed link that opens in a new tab gives the earlier plan to %s: %#", (_, userId, link, age, deviceOwner, given) => {
    const { local, tab } = emptyPlanner(deviceOwner);
    noteTabAttempt(tab, "guest-link", Date.now() + age);
    holdGuestPlanForLink(local, tab, "guest-link", Date.now() + age);
    noteLinkSignIn(local, link, token(userId));
    bindDeviceAccountOwner(userId, local, storage());
    bindDeviceAccountOwner(userId, local, tab);
    expect(earlier(local, userId)).toEqual(given);
    const left = Array.from({ length: local.length }, (_, index) => local.getItem(local.key(index)!)).join();
    expect(left.includes("Soho")).toBe(given.length > 0);
  });

  it("keeps the earlier plan when a tab without proof binds before the tab that signs in", () => {
    const { local, tab } = emptyPlanner();
    noteTabSignIn(tab, token("account-a"));
    holdGuestPlanForTabSignIn(local, tab, token("account-a"));
    bindDeviceAccountOwner("account-a", local, storage());
    bindDeviceAccountOwner("account-a", local, tab);
    expect(earlier(local, "account-a")).toEqual(["Soho"]);
  });

  it("waits for the link without the earlier plan when the device has no room for both", () => {
    const { local, tab } = emptyPlanner();
    keepGuestPlanForSignIn(local, tab);
    showTabPlan(local, tab, { [PLAN_INTAKE_STORAGE_KEY]: "the plan on the page" });
    const small = { ...local, setItem: (key: string, value: string) => { if (value.includes("Soho")) throw new DOMException("full", "QuotaExceededError"); local.setItem(key, value); } };
    holdGuestPlanForLink(small, tab, "guest-link", Date.now() + HOUR);
    noteLinkSignIn(local, "guest-link", token("account-a"));
    bindDeviceAccountOwner("account-a", local, storage());
    expect(local.getItem(PLAN_INTAKE_STORAGE_KEY)).toBe("the plan on the page");
  });
});
