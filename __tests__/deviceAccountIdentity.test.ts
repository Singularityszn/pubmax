import { setProviderIdentity } from "@/lib/authProviderRevision";
import { markAddLinkDoorTaken, peekAddLinkDoorTaken } from "@/lib/addLink";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  bindDeviceAccountOwner,
  clearDeviceAccountArtifacts,
  clearDeviceAccountSessionArtifacts,
  clearDepartedTabSession,
  deviceAccountOwner,
  DEVICE_ACCOUNT_OWNER_KEY,
  NEAR_DRINK_FILTERS_KEY,
  DEVICE_IDENTITY_CHANGED_EVENT,
  DEVICE_IDENTITY_LOCAL_KEYS,
  DEVICE_IDENTITY_SESSION_KEYS,
  liveAccountDeparted,
  readTabOwnedAskPlanDraft,
  releaseDeviceAccountOwner,
  setAsideDeviceOwnerPlan,
  readDeviceAccountSessionRevision,
  subscribeDeviceAccountSession,
  subscribeDeviceIdentity,
} from "@/lib/deviceAccountIdentity";
import { LAST_MAP_PICTURE_KEY } from "@/lib/lastMapPicture";
import { LOCAL_PAL_KEY } from "@/lib/localPal";
import { OPTIMISTIC_SPILL_STORAGE_KEY } from "@/lib/optimisticSpillPost";
import { NIGHT_PROFILE_DEVICE_KEY } from "@/lib/nightProfileDeviceProvenance";
import { keepDeviceRsvp, readDeviceRsvp } from "@/lib/planInvite";
import { readLegRouteOnMap, showLegRouteOnMap } from "@/lib/legRouteOnMap";
import { bindPlanActionToSavedPlan, consumePlanActionReturn, finishPlanActionShare, keepGuestPlanForSignIn, keepTabPlanForSignIn, ownedPlanActionReturn, planActionDefersHandleClaim, PLAN_ACTION_RETURN_PARAM, PLAN_SIGN_IN_KEY, preparePlanActionReturn, safePlanActionReturnTo, showTabPlan, subscribePlanAction } from "@/lib/planSignIn";
import { chooseOwnerPlan, keepOpenRequestInFront, PLAN_OWNER_HOLD_KEY, readPlanOwnerHold, ownerPlansToChoose } from "@/lib/planOwnerHold";
import { PLANNING_INTENT_STORAGE_KEY } from "@/lib/planStorageKeys";

function fakeStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
    removeItem: (key: string) => {
      values.delete(key);
    },
  };
}

function sweepableStorage(initial: Record<string, string> = {}) {
  const storage = fakeStorage(initial);
  return {
    ...storage,
    get length() {
      return storage.values.size;
    },
    key: (index: number) => [...storage.values.keys()][index] ?? null,
  };
}

/** What account A leaves behind on a device it was signed into. */
function deviceAfterAccountA() {
  const local = fakeStorage({
    pubmax_handle: "karan",
    "pubmax:comment:handle": "karan",
    pubmax_round_anonymous_identity_v1: JSON.stringify({
      owner: "anonymous",
      handle: "karan",
    }),
    "pubmax:identityNudge:pending:v1": "plan",
    "pubmax:identityNudge:pendingAt:v1": "1",
    "pubmax:identityNudge:dismissedAt:v1": "1",
    "pubmax-badge-event-opt-ins": "some-event",
    [NEAR_DRINK_FILTERS_KEY]: "coffee:five:10",
    [DEVICE_ACCOUNT_OWNER_KEY]: "user-a",
  });
  const session = fakeStorage({
    "pubmax:referral-follow-handle": "karan",
    "pubmax:arrival-welcome:v1": '{"intent":"signin","at":1}',
  });
  return { local, session };
}

describe("device account identity", () => {
  let device: ReturnType<typeof deviceAfterAccountA>;

  beforeEach(() => {
    device = deviceAfterAccountA();
  });

  it.each(["switch", "sign-out", "tab-departure"])("clears a pending Plan intent on %s", (transition) => {
    const local = fakeStorage({ [DEVICE_ACCOUNT_OWNER_KEY]: "user-a" });
    const session = fakeStorage({ [PLANNING_INTENT_STORAGE_KEY]: "account-a intent" });
    if (transition === "switch") bindDeviceAccountOwner("user-b", local, session);
    else if (transition === "sign-out") releaseDeviceAccountOwner(local, session);
    else clearDepartedTabSession(session);
    expect(session.getItem(PLANNING_INTENT_STORAGE_KEY)).toBeNull();
  });

  it("keeps a guest add intent through first sign-in but removes it on account switch", () => {
    const local = sweepableStorage();
    const now = Date.now();
    markAddLinkDoorTaken(local, now, "mate");
    bindDeviceAccountOwner("first-user", local);
    expect(peekAddLinkDoorTaken(local, now, "mate")).toBe(true);
    bindDeviceAccountOwner("second-user", local);
    expect(peekAddLinkDoorTaken(local, now, "mate")).toBe(false);
    markAddLinkDoorTaken(local, now, "mate");
    releaseDeviceAccountOwner(local);
    expect(peekAddLinkDoorTaken(local, now, "mate")).toBe(false);
  });

  it.each(["switch", "sign-out", "unstamped"])("clears saved invite replies on %s", (transition) => {
    const local = sweepableStorage(transition === "unstamped" ? {} : { [DEVICE_ACCOUNT_OWNER_KEY]: "user-a" });
    keepDeviceRsvp("plan-a", local, "declined");
    keepDeviceRsvp("plan-b", local, "guest-1");
    local.setItem("unrelated", "keep");
    if (transition === "sign-out") releaseDeviceAccountOwner(local);
    else bindDeviceAccountOwner("user-b", local);
    expect(readDeviceRsvp("plan-a", local)).toBeNull();
    expect(readDeviceRsvp("plan-b", local)).toBeNull();
    expect(local.getItem("unrelated")).toBe("keep");
  });

  it("keeps saved invite replies for the same account", () => {
    const local = sweepableStorage({ [DEVICE_ACCOUNT_OWNER_KEY]: "user-a" });
    keepDeviceRsvp("plan-a", local, "declined");
    bindDeviceAccountOwner("user-a", local);
    expect(readDeviceRsvp("plan-a", local)).toBe("declined");
  });

  it("clears a held Plan invite when an account leaves this tab", () => {
    const key = "pubmax:plan-invite-join:v1:plan-a";
    const session = sweepableStorage({ [key]: "private invite" });
    clearDepartedTabSession(session);
    expect(session.getItem(key)).toBeNull();
  });

  // A's tab after a lost session: A's Pal request is kept for A (#3723), and nobody is signed in.
  const tabKeptForA = () => ({
    local: sweepableStorage({ [DEVICE_ACCOUNT_OWNER_KEY]: "user-a" }),
    session: sweepableStorage({ "pubmax:tab-account-owner:v1": "user-a", "pubmax:ask-plan-draft:v1": '{"query":"A old"}' }),
  });

  it("holds A's kept Pal request from everyone but A", () => {
    const { local, session } = tabKeptForA();
    expect(readTabOwnedAskPlanDraft(session, null, local)).toEqual({ raw: null, held: true });
    expect(readTabOwnedAskPlanDraft(session, undefined, local)).toEqual({ raw: null, held: true });
    expect(readTabOwnedAskPlanDraft(session, "user-b", local)).toEqual({ raw: null, held: true });
    setProviderIdentity("supabase", "user-a");
    try {
      expect(readTabOwnedAskPlanDraft(session, "user-a", local)).toEqual({ raw: '{"query":"A old"}', held: false });
    } finally {
      setProviderIdentity("supabase", null);
    }
    expect(session.getItem("pubmax:ask-plan-draft:v1")).toBe('{"query":"A old"}');
    expect(readTabOwnedAskPlanDraft(sweepableStorage({ "pubmax:ask-plan-draft:v1": "guest" }), null, fakeStorage())).toEqual({ raw: "guest", held: false });
  });

  it("does not transfer a previous account's tab as a guest Plan", () => {
    const { local, session } = tabKeptForA();
    local.removeItem(DEVICE_ACCOUNT_OWNER_KEY);
    expect(keepGuestPlanForSignIn(local, session)).toBe(true);
    bindDeviceAccountOwner("user-b", local, session);
    expect(session.getItem("pubmax:ask-plan-draft:v1")).toBeNull();
  });

  it("gives B nothing of A's kept Pal request", () => {
    const { local, session } = tabKeptForA();
    bindDeviceAccountOwner("user-b", local, session);
    expect(session.getItem("pubmax:ask-plan-draft:v1")).toBeNull();
    expect(readTabOwnedAskPlanDraft(session, "user-b", local)).toEqual({ raw: null, held: false });
  });

  it("keeps only an explicitly handed-off guest Plan through first sign-in, as the composer last wrote it", () => {
    const local = fakeStorage({ "pubmax:plan-route-draft:v2": "guest route", pubmax_handle: "stale" });
    const session = fakeStorage({
      "pubmax:plan-draft:v2": "guest request",
      "pubmax:plan-draft:v1": "legacy request",
      "pubmax:ask-plan-draft:v1": '{"query":"soho"}',
      [PLANNING_INTENT_STORAGE_KEY]: "guest intent",
    });
    showTabPlan(local, session, { "pubmax:plan-route-draft:v2": "guest route" });
    expect(keepGuestPlanForSignIn(local, session)).toBe(true);
    // The Plan page mounts again before sign-in resolves and saves its draft.
    session.setItem("pubmax:plan-draft:v2", "guest request, saved again");
    session.removeItem("pubmax:plan-draft:v1");
    bindDeviceAccountOwner("new-account", local, session);
    expect(local.getItem("pubmax:plan-route-draft:v2")).toBe("guest route");
    expect(session.getItem("pubmax:plan-draft:v2")).toBe("guest request, saved again");
    expect(session.getItem("pubmax:plan-draft:v1")).toBeNull();
    expect(session.getItem("pubmax:ask-plan-draft:v1")).toBe('{"query":"soho"}');
    expect(session.getItem(PLANNING_INTENT_STORAGE_KEY)).toBe("guest intent");
    expect(local.getItem("pubmax_handle")).toBeNull();
    expect(session.getItem("pubmax:plan-sign-in:v1")).toBeNull();
  });

  describe("the owner's Plan while a visitor uses the device", () => {
    const ROUTE = "pubmax:plan-route-draft:v2";
    const DRAFT = "pubmax:plan-draft:v2";
    type Store = ReturnType<typeof sweepableStorage>;
    function deviceWithoutA(route = "A route", draft = "A request") {
      const local = sweepableStorage({ [DEVICE_ACCOUNT_OWNER_KEY]: "user-a", [ROUTE]: route });
      const tab = sweepableStorage({ "pubmax:tab-account-owner:v1": "user-a", [DRAFT]: draft });
      setAsideDeviceOwnerPlan(local, tab);
      return { local, tab };
    }
    const front = (local: Store, tab: Store) => [local.getItem(ROUTE), tab.getItem(DRAFT)];
    const asked = (local: Store, tab: Store) => ownerPlansToChoose(local, tab, "user-a")?.waiting.records[ROUTE] ?? null;
    const answer = (local: Store, tab: Store, plan: "front" | "waiting") => chooseOwnerPlan(local, tab, "user-a", ownerPlansToChoose(local, tab, "user-a")![plan]);
    function visitorPlans(local: Store, tab: Store) {
      expect(front(local, tab)).toEqual([null, null]);
      local.setItem(ROUTE, "visitor route");
      tab.setItem(DRAFT, "visitor request");
      // Another load, and another tab, must not take the visitor's Plan for A's.
      setAsideDeviceOwnerPlan(local, tab);
      setAsideDeviceOwnerPlan(local, sweepableStorage());
      expect(front(local, tab)).toEqual(["visitor route", "visitor request"]);
      expect(asked(local, tab)).toBeNull();
    }

    it("returns A's Plan without a question when nothing newer is in front", () => {
      const { local, tab } = deviceWithoutA();
      expect(front(local, tab)).toEqual([null, null]);
      bindDeviceAccountOwner("user-a", local, tab);
      expect(front(local, tab)).toEqual(["A route", "A request"]);
      expect(asked(local, tab)).toBeNull();
    });

    it.each([
      ["waiting", ["A route", "A request"], ["visitor route", "visitor request"]],
      ["front", ["visitor route", "visitor request"], ["A route", "A request"]],
    ] as const)("asks before a newer Plan gives way, and keeps both when A picks the %s one", (choice, picked, waits) => {
      const { local, tab } = deviceWithoutA();
      visitorPlans(local, tab);
      bindDeviceAccountOwner("user-a", local, tab);
      bindDeviceAccountOwner("user-a", local, tab);
      expect(front(local, tab)).toEqual(["visitor route", "visitor request"]);
      expect(asked(local, tab)).toBe("A route");
      expect(answer(local, tab, choice)).toBe("opened");
      expect(front(local, tab)).toEqual(picked);
      expect(asked(local, tab)).toBeNull();
      // The chosen Plan is saved or cleared, and the other one returns.
      local.removeItem(ROUTE);
      tab.removeItem(DRAFT);
      bindDeviceAccountOwner("user-a", local, tab);
      expect(front(local, tab)).toEqual(waits);
    });

    it("leaves a form that is open for a request in front, and asks", () => {
      const { local, tab } = deviceWithoutA();
      const closes = keepOpenRequestInFront();
      try {
        bindDeviceAccountOwner("user-a", local, tab);
        expect(front(local, tab)).toEqual([null, null]);
        expect(asked(local, tab)).toBe("A route");
      } finally { closes(); }
      bindDeviceAccountOwner("user-a", local, tab);
      expect(front(local, tab)).toEqual(["A route", "A request"]);
    });

    function headerSignIn(local: Store, tab: Store) {
      keepTabPlanForSignIn(local, tab);
      bindDeviceAccountOwner("user-a", local, tab);
    }

    it("keeps the Plan in front of A's header sign-in, and asks until A answers", () => {
      const { local, tab } = deviceWithoutA();
      visitorPlans(local, tab);
      showTabPlan(local, tab, { [ROUTE]: "visitor route" });
      local.setItem(ROUTE, "a second visitor's route");
      headerSignIn(local, tab);
      for (const leaves of [true, false]) {
        expect(front(local, tab)).toEqual(["visitor route", "visitor request"]);
        expect(asked(local, tab)).toBe("A route");
        if (!leaves) continue;
        setAsideDeviceOwnerPlan(local, tab);
        expect(front(local, tab)).toEqual([null, null]);
        bindDeviceAccountOwner("user-a", local, tab);
      }
    });

    it.each([
      ["words", { conciergeQuery: "Two" }, true],
      ["a name", { title: "Sam's birthday", entryMode: "manual" }, true],
      ["nothing", { title: "Tonight, sorted" }, false],
      ["an empty create sheet", { entryMode: "manual" }, false],
    ])("decides the same for a draft that holds %s, whichever door A signs in through", (_, fields, asks) => {
      const link = (local: Store, tab: Store) => bindDeviceAccountOwner("user-a", local, tab);
      const saveOrImport = (local: Store, tab: Store) => { keepGuestPlanForSignIn(local, tab); link(local, tab); };
      for (const signIn of [headerSignIn, saveOrImport, link]) {
        const { local, tab } = deviceWithoutA();
        const draft = JSON.stringify({ draft: { title: "", conciergeQuery: "", stops: [], requestIntake: { settledSteps: [] }, ...fields } });
        tab.setItem(DRAFT, draft);
        signIn(local, tab);
        expect(front(local, tab)).toEqual(asks ? [null, draft] : ["A route", "A request"]);
        expect(asked(local, tab)).toBe(asks ? "A route" : null);
      }
    });

    it("keeps a tab's own route after A answered in another tab", () => {
      const { local, tab } = deviceWithoutA();
      visitorPlans(local, tab);
      keepGuestPlanForSignIn(local, tab);
      const other = sweepableStorage();
      bindDeviceAccountOwner("user-a", local, other);
      expect(answer(local, other, "waiting")).toBe("opened");
      expect(local.getItem(ROUTE)).toBe("A route");
      bindDeviceAccountOwner("user-a", local, tab);
      expect(front(local, tab)).toEqual(["visitor route", "visitor request"]);
    });

    it("never mixes two Plans across the device and its tabs", () => {
      const { local, tab } = deviceWithoutA();
      const other = sweepableStorage({ "pubmax:tab-account-owner:v1": "user-a", [DRAFT]: "A request in another tab" });
      setAsideDeviceOwnerPlan(local, other);
      // The visitor's Plan has a request in the other tab only, and no route.
      other.setItem(DRAFT, "visitor request in another tab");
      bindDeviceAccountOwner("user-a", local, tab);
      expect(front(local, tab)).toEqual(["A route", "A request"]);
      bindDeviceAccountOwner("user-a", local, other);
      expect(front(local, other)).toEqual(["A route", "A request in another tab"]);
      expect(ownerPlansToChoose(local, other, "user-a")?.waiting.records).toMatchObject({ [ROUTE]: null, [DRAFT]: "visitor request in another tab" });
      expect(answer(local, other, "waiting")).toBe("opened");
      expect(front(local, other)).toEqual([null, "visitor request in another tab"]);
      bindDeviceAccountOwner("user-a", local, tab);
      expect(front(local, tab)).toEqual(["A route", "A request"]);
    });

    it("clears both Plans for a different account", () => {
      const { local, tab } = deviceWithoutA();
      visitorPlans(local, tab);
      bindDeviceAccountOwner("user-b", local, tab);
      for (const store of [local, tab]) {
        expect(Array.from({ length: store.length }, (_, index) => store.getItem(store.key(index)!)).join()).not.toMatch(/A r|visitor/);
      }
    });

    it("lets A save the Plan they signed in for, then returns the one that waited", () => {
      const { local, tab } = deviceWithoutA();
      visitorPlans(local, tab);
      expect(keepGuestPlanForSignIn(local, tab)).toBe(true);
      bindDeviceAccountOwner("user-a", local, tab);
      bindDeviceAccountOwner("user-a", local, tab);
      expect(front(local, tab)).toEqual(["visitor route", "visitor request"]);
      // A second departure before the Save keeps both Plans.
      setAsideDeviceOwnerPlan(local, tab);
      expect(front(local, tab)).toEqual([null, null]);
      bindDeviceAccountOwner("user-a", local, tab);
      expect(local.getItem(ROUTE)).toBe("visitor route");
      local.removeItem(ROUTE);
      tab.removeItem(DRAFT);
      bindDeviceAccountOwner("user-a", local, tab);
      expect(front(local, tab)).toEqual(["A route", "A request"]);
    });

    it("keeps A's bytes in place, and from the visitor, when the browser is full", () => {
      const local = sweepableStorage({ [DEVICE_ACCOUNT_OWNER_KEY]: "user-a", [ROUTE]: "A route" });
      const tab = sweepableStorage({ "pubmax:tab-account-owner:v1": "user-a", [DRAFT]: "A request" });
      const write = tab.setItem;
      tab.setItem = (key, value) => {
        if (key.startsWith(PLAN_OWNER_HOLD_KEY)) throw new DOMException("full", "QuotaExceededError");
        write.call(tab, key, value);
      };
      setAsideDeviceOwnerPlan(local, tab);
      expect(readPlanOwnerHold().withheld).toBe(true);
      expect(front(local, tab)).toEqual(["A route", "A request"]);
      bindDeviceAccountOwner("user-a", local, tab);
      expect(readPlanOwnerHold().withheld).toBe(false);
      expect(front(local, tab)).toEqual(["A route", "A request"]);
    });
  });

  it("resumes the Plan action only for the intended tab, account and destination", () => {
    const local = fakeStorage();
    const session = fakeStorage();
    const original = new URL("https://pubmaxxing.com/plan?src=lane");
    const result = preparePlanActionReturn(local, session, original);
    const returned = new URL(result!, original.origin);
    const id = returned.searchParams.get(PLAN_ACTION_RETURN_PARAM)!;
    bindDeviceAccountOwner("new-account", local, session);

    expect(consumePlanActionReturn(fakeStorage(), "new-account", "/plan", id)).toBe(false);
    expect(consumePlanActionReturn(session, "other-account", "/plan", id)).toBe(false);
    expect(consumePlanActionReturn(session, "new-account", "/plan/other", id)).toBe(false);
    expect(consumePlanActionReturn(session, "new-account", "/plan", "unrelated")).toBe(false);
    expect(consumePlanActionReturn(session, "new-account", "/plan", id)).toBe(true);
    expect(consumePlanActionReturn(session, "new-account", "/plan", id)).toBe(false);
  });

  it("sends only the tapping tab back to its Plan when the emailed link signs in from a new tab", () => {
    const local = fakeStorage({ [DEVICE_ACCOUNT_OWNER_KEY]: "user-a", "pubmax:plan-route-draft:v2": "private route" });
    const original = fakeStorage({ "pubmax:plan-draft:v2": "private request" });
    const from = preparePlanActionReturn(local, original, new URL("https://pubmaxxing.com/plan#share"))!;
    const fresh = fakeStorage();
    bindDeviceAccountOwner("user-a", local, fresh);
    bindDeviceAccountOwner("user-a", local, original);

    expect(ownedPlanActionReturn(fresh, "user-a", from)).toBeNull();
    expect(ownedPlanActionReturn(original, "user-b", from)).toBeNull();
    expect(ownedPlanActionReturn(original, "user-a", from.replace(/resumePlanAction=[^&#]+/, `resumePlanAction=${crypto.randomUUID()}`))).toBeNull();
    expect(ownedPlanActionReturn(original, "user-a", from)).toBe(from);
    expect(local.getItem("pubmax:plan-route-draft:v2")).toBe("private route");
    expect(original.getItem("pubmax:plan-draft:v2")).toBe("private request");
    const id = new URL(from, "https://pubmaxxing.com").searchParams.get(PLAN_ACTION_RETURN_PARAM)!;
    expect(consumePlanActionReturn(original, "user-a", "/plan", id)).toBe(true);
    expect(ownedPlanActionReturn(original, "user-a", from)).toBeNull();
  });

  it.each(["same", "different"])("handles an expired session returning as the %s account", (account) => {
    const local = fakeStorage({ [DEVICE_ACCOUNT_OWNER_KEY]: "user-a", "pubmax:plan-route-draft:v2": "private route" });
    const session = fakeStorage({ "pubmax:plan-draft:v2": "private request" });
    const result = preparePlanActionReturn(local, session, new URL("https://pubmaxxing.com/plan#share"));
    expect(result).not.toBeNull();
    const id = new URL(result!, "https://pubmaxxing.com").searchParams.get(PLAN_ACTION_RETURN_PARAM)!;
    const userId = account === "same" ? "user-a" : "user-b";
    bindDeviceAccountOwner(userId, local, session);
    expect(consumePlanActionReturn(session, userId, "/plan", id)).toBe(account === "same");
    expect(local.getItem("pubmax:plan-route-draft:v2")).toBe(account === "same" ? "private route" : null);
    expect(session.getItem("pubmax:plan-draft:v2")).toBe(account === "same" ? "private request" : null);
  });

  it("defers the owned account's handle independently of the consumed resume destination", () => {
    const local = fakeStorage();
    const session = fakeStorage();
    const returned = new URL(preparePlanActionReturn(local, session, new URL("https://pubmaxxing.com/plan"))!, "https://pubmaxxing.com");
    bindDeviceAccountOwner("new-account", local, session);
    expect(planActionDefersHandleClaim(session, "new-account")).toBe(true);
    expect(planActionDefersHandleClaim(session, "other-account")).toBe(false);
    expect(consumePlanActionReturn(session, "new-account", "/plan", returned.searchParams.get(PLAN_ACTION_RETURN_PARAM)!)).toBe(true);
    const planId = "6a7d6f2e-0c1a-4c4b-9c3d-1f2a3b4c5d6e";
    bindPlanActionToSavedPlan(session, "other-account", planId);
    expect(finishPlanActionShare(session, "new-account", planId)).toBe(false);
    bindPlanActionToSavedPlan(session, "new-account", planId);
    expect(planActionDefersHandleClaim(session, "new-account")).toBe(true);
    expect(finishPlanActionShare(session, "other-account", planId)).toBe(false);
    expect(finishPlanActionShare(session, "new-account", "another-plan")).toBe(false);
    expect(planActionDefersHandleClaim(session, "new-account")).toBe(true);
    expect(finishPlanActionShare(session, "new-account", planId)).toBe(true);
    expect(planActionDefersHandleClaim(session, "new-account")).toBe(false);
  });

  it.each(["occasion=quiet", "query=Three+pubs+in+Soho", "describe=Quiet+in+Clapham+for+4%2C+not+pricey"])("keeps the restored route ahead of %s on sign-in returns", (input) => {
    const local = fakeStorage({ "pubmax:plan-route-draft:v2": "ordered guest route" });
    const session = fakeStorage();
    showTabPlan(local, session, { "pubmax:plan-route-draft:v2": "ordered guest route" });
    const returned = new URL(preparePlanActionReturn(local, session, new URL(`https://pubmaxxing.com/plan?${input}&src=lane#share`))!, "https://pubmaxxing.com");
    expect([...returned.searchParams.keys()].sort()).toEqual([PLAN_ACTION_RETURN_PARAM, "src"].sort());
    expect(returned.searchParams.get("src")).toBe("lane");
    expect(returned.hash).toBe("#share");
    const id = returned.searchParams.get(PLAN_ACTION_RETURN_PARAM)!;
    expect(safePlanActionReturnTo(`/plan?${input}&src=lane&${PLAN_ACTION_RETURN_PARAM}=${id}#share`)).toBe(`${returned.pathname}${returned.search}${returned.hash}`);
    bindDeviceAccountOwner("new-account", local, session);
    expect(local.getItem("pubmax:plan-route-draft:v2")).toBe("ordered guest route");
    expect(consumePlanActionReturn(session, "new-account", "/plan", id)).toBe(true);
  });

  it.each(["/plan", "/plan/6a7d6f2e-0c1a-4c4b-9c3d-1f2a3b4c5d6e"])("expires both automatic resume and handle deferral for %s", (path) => {
    vi.useFakeTimers();
    try {
      const local = fakeStorage();
      const session = fakeStorage();
      const returned = new URL(preparePlanActionReturn(local, session, new URL(path, "https://pubmaxxing.com"))!, "https://pubmaxxing.com");
      bindDeviceAccountOwner("new-account", local, session);
      vi.advanceTimersByTime(31 * 60_000);
      expect(consumePlanActionReturn(session, "new-account", path, returned.searchParams.get(PLAN_ACTION_RETURN_PARAM)!)).toBe(false);
      expect(planActionDefersHandleClaim(session, "new-account")).toBe(false);
      const planId = "6a7d6f2e-0c1a-4c4b-9c3d-1f2a3b4c5d6e";
      if (path === "/plan") bindPlanActionToSavedPlan(session, "new-account", planId);
      expect(finishPlanActionShare(session, "new-account", planId)).toBe(false);
      expect(planActionDefersHandleClaim(session, "new-account")).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("notifies an open tab when its pending action expires", () => {
    vi.useFakeTimers();
    vi.stubGlobal("window", new EventTarget());
    try {
      const local = fakeStorage();
      const session = fakeStorage();
      preparePlanActionReturn(local, session, new URL("https://pubmaxxing.com/plan"));
      bindDeviceAccountOwner("new-account", local, session);
      const changes: boolean[] = [];
      const unsubscribe = subscribePlanAction(session, "new-account", () => {
        changes.push(planActionDefersHandleClaim(session, "new-account"));
      });
      vi.advanceTimersByTime(30 * 60_000 + 1);
      expect(changes).toEqual([false]);
      unsubscribe();
    } finally {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });

  it.each(["expired", "sign-out", "account-change"])("does not recover the guest handoff after %s", (reason) => {
    const local = fakeStorage({ "pubmax:plan-route-draft:v2": "private route" });
    const session = fakeStorage({ "pubmax:plan-draft:v2": "private request" });
    showTabPlan(local, session, { "pubmax:plan-route-draft:v2": "private route" });
    expect(keepGuestPlanForSignIn(local, session)).toBe(true);
    if (reason === "expired") {
      const held = JSON.parse(session.getItem(PLAN_SIGN_IN_KEY)!);
      session.setItem(PLAN_SIGN_IN_KEY, JSON.stringify({ ...held, at: Date.now() - 31 * 60_000 }));
    } else if (reason === "sign-out") releaseDeviceAccountOwner(local, session);
    else local.setItem(DEVICE_ACCOUNT_OWNER_KEY, "other-person");
    bindDeviceAccountOwner("new-account", local, session);
    expect(local.getItem("pubmax:plan-route-draft:v2")).toBeNull();
    expect(session.getItem("pubmax:plan-draft:v2")).toBeNull();
  });

  it("names every artifact it is responsible for", () => {
    // A key added to either list without a home here would be cleared without
    // anyone knowing why, and a key MISSING from them is the whole defect.
    expect(DEVICE_IDENTITY_LOCAL_KEYS).toContain("pubmax_handle");
    expect(new Set(DEVICE_IDENTITY_LOCAL_KEYS).size).toBe(
      DEVICE_IDENTITY_LOCAL_KEYS.length,
    );
    expect(new Set(DEVICE_IDENTITY_SESSION_KEYS).size).toBe(
      DEVICE_IDENTITY_SESSION_KEYS.length,
    );
    expect(DEVICE_IDENTITY_LOCAL_KEYS).not.toContain(DEVICE_ACCOUNT_OWNER_KEY);
  });

  it.each(["owner-change", "unstamped", "tab-departure", "sign-out"])(
    "clears all private drafts and dismissals on %s",
    (transition) => {
      const drafts = {
        "pubmax_pint_drop_draft:venue-1": '{"version":2}',
        "pubmax_pint_drop_draft:venue-2": '{"version":2}',
        "pubmaxx:price-mission-dismiss:v1": '["venue-1"]',
        "pubmax:ask-plan-draft:v1": '{"query":"soho"}',
      };
      const session = sweepableStorage({ ...drafts, "pubmax:unrelated": "keep" });
      const local = fakeStorage(transition === "unstamped" ? {} : { [DEVICE_ACCOUNT_OWNER_KEY]: "user-a" });
      bindDeviceAccountOwner(transition === "unstamped" ? "user-b" : "user-a", local, session);
      if (transition !== "unstamped") {
        for (const [key, value] of Object.entries(drafts)) expect(session.getItem(key)).toBe(value);
        if (transition === "sign-out") releaseDeviceAccountOwner(local, session);
        else if (transition === "tab-departure") clearDeviceAccountSessionArtifacts(session);
        else bindDeviceAccountOwner("user-b", local, session);
      }
      for (const key of Object.keys(drafts)) expect(session.getItem(key)).toBeNull();
      expect(session.getItem("pubmax:unrelated")).toBe("keep");
    },
  );

  it("invalidates mounted session readers only after the private artifacts are cleared", () => {
    const session = sweepableStorage({
      "pubmax_pint_drop_draft:venue-1": "private note",
      "pubmaxx:price-mission-dismiss:v1": "private skip",
      "pubmax:ask-plan-draft:v1": "private plan",
    });
    const revision = readDeviceAccountSessionRevision();
    const notice = vi.fn(() => {
      expect(session.values.size).toBe(0);
      expect(readDeviceAccountSessionRevision()).toBeGreaterThan(revision);
    });
    const unsubscribe = subscribeDeviceAccountSession(notice);
    try {
      bindDeviceAccountOwner("user-a", device.local, session);
      expect(notice).not.toHaveBeenCalled();
      releaseDeviceAccountOwner(device.local, session);
      expect(notice).toHaveBeenCalledTimes(1);
    } finally {
      unsubscribe();
    }
  });

  it("clears the previous account's whole set when a second account signs in", () => {
    expect(bindDeviceAccountOwner("user-b", device.local, device.session)).toBe(
      true,
    );
    expect(device.local.getItem(NEAR_DRINK_FILTERS_KEY)).toBeNull();
    for (const key of DEVICE_IDENTITY_LOCAL_KEYS) {
      expect(device.local.getItem(key)).toBeNull();
    }
    for (const key of DEVICE_IDENTITY_SESSION_KEYS) {
      expect(device.session.getItem(key)).toBeNull();
    }
    expect(deviceAccountOwner(device.local)).toBe("user-b");
  });

  it("clears private Round turn orders on an account switch, but preserves an ordinary same-account return", () => {
    const key = "pubmax:wild-round-rota:v1";
    device.session.setItem(key, JSON.stringify({ ownerId: "user-a", names: ["Sam"] }));
    bindDeviceAccountOwner("user-a", device.local, device.session);
    expect(device.session.getItem(key)).not.toBeNull();
    bindDeviceAccountOwner("user-b", device.local, device.session);
    expect(device.session.getItem(key)).toBeNull();
  });

  it("leaves the set alone when the same account signs in again", () => {
    expect(bindDeviceAccountOwner("user-a", device.local, device.session)).toBe(
      false,
    );
    expect(device.local.getItem("pubmax_handle")).toBe("karan");
  });

  it.each(["user-a", "user-b"])("keeps an expired tab draft only for its owner when %s signs in", (returningUser) => {
    const local = sweepableStorage();
    const expiredTab = sweepableStorage();
    const otherTab = sweepableStorage();
    bindDeviceAccountOwner("user-a", local, expiredTab);
    expiredTab.setItem("pubmax:plan-draft:v2", "A's private draft");
    clearDepartedTabSession(expiredTab, true);

    if (returningUser === "user-b") bindDeviceAccountOwner("user-b", local, otherTab);
    bindDeviceAccountOwner(returningUser, local, expiredTab);

    expect(expiredTab.getItem("pubmax:plan-draft:v2")).toBe(returningUser === "user-a" ? "A's private draft" : null);
  });

  it.each(["switch", "sign-out"])("retires personal Plan drafts after %s", (transition) => {
    const localKeys = ["pubmaxx:plan-route-draft:v1", "pubmax:plan-route-draft:v2", "pubmax:plan-intake:v1"];
    const sessionKeys = ["pubmaxx:plan-draft:v1", "pubmax:plan-draft:v2"];
    const personalDraft = JSON.stringify({ conciergeQuery: "A's private outing", accessibilityNeeds: ["step-free"] });
    for (const key of localKeys) device.local.setItem(key, personalDraft);
    for (const key of sessionKeys) device.session.setItem(key, personalDraft);
    bindDeviceAccountOwner("user-a", device.local, device.session);
    for (const key of localKeys) expect(device.local.getItem(key)).toBe(personalDraft);
    for (const key of sessionKeys) expect(device.session.getItem(key)).toBe(personalDraft);
    if (transition === "switch") bindDeviceAccountOwner("user-b", device.local, device.session);
    else releaseDeviceAccountOwner(device.local, device.session);
    for (const key of localKeys) expect(device.local.getItem(key)).toBeNull();
    for (const key of sessionKeys) expect(device.session.getItem(key)).toBeNull();
  });

  it("preserves a chosen way for the same owner and retires it for the next owner", () => {
    showLegRouteOnMap({ legKey: "venue-a>venue-b", option: {
      id: "walk", kind: "walk", minutes: 6, farePence: 0, fareLevel: null, walkMetres: null, parts: [],
      estimate: false, fastest: true, cheapest: true,
    } });
    bindDeviceAccountOwner("user-a", device.local, device.session);
    expect(readLegRouteOnMap()?.legKey).toBe("venue-a>venue-b");
    bindDeviceAccountOwner("user-b", device.local, device.session);
    expect(readLegRouteOnMap()).toBeNull();
  });

  it("treats an unstamped device as somebody else's", () => {
    // The live browser on the day this ships: a cached handle nobody vouched
    // for. It may not act as this account; the canonical read re-establishes it.
    const local = fakeStorage({ pubmax_handle: "karan" });
    expect(bindDeviceAccountOwner("user-b", local)).toBe(true);
    expect(local.getItem("pubmax_handle")).toBeNull();
    expect(deviceAccountOwner(local)).toBe("user-b");
  });

  it("takes a MIRRORED Night Profile with the account, and leaves a typed one", () => {
    const mirrored = fakeStorage({
      [NIGHT_PROFILE_DEVICE_KEY]: JSON.stringify({
        version: 1,
        profile: {},
        source: "account",
      }),
    });
    clearDeviceAccountArtifacts(mirrored);
    expect(mirrored.getItem(NIGHT_PROFILE_DEVICE_KEY)).toBeNull();

    const typedHere = fakeStorage({
      [NIGHT_PROFILE_DEVICE_KEY]: JSON.stringify({
        version: 1,
        profile: {},
        source: "device",
      }),
    });
    clearDeviceAccountArtifacts(typedHere);
    expect(typedHere.getItem(NIGHT_PROFILE_DEVICE_KEY)).not.toBeNull();

    // "Saved on this device" predates the stamp: it stays device-scoped.
    const legacy = fakeStorage({
      [NIGHT_PROFILE_DEVICE_KEY]: JSON.stringify({ version: 1, profile: {} }),
    });
    clearDeviceAccountArtifacts(legacy);
    expect(legacy.getItem(NIGHT_PROFILE_DEVICE_KEY)).not.toBeNull();
  });

  it("takes the picture of the last map with the account, without waking other tabs for each new one", () => {
    const local = fakeStorage({ [LAST_MAP_PICTURE_KEY]: "{}" });
    clearDeviceAccountArtifacts(local);
    expect([local.getItem(LAST_MAP_PICTURE_KEY), new Set<string>(DEVICE_IDENTITY_LOCAL_KEYS).has(LAST_MAP_PICTURE_KEY)]).toEqual([null, false]);
  });

  it("takes the unconfirmed Pint Drops with the account, on a switch and on sign-out", () => {
    // A failed or still-confirming drop of account A must not show in account
    // B's feed, and Feed's Retry must not post it under B's name.
    expect(DEVICE_IDENTITY_LOCAL_KEYS).toContain(OPTIMISTIC_SPILL_STORAGE_KEY);
    const spills = JSON.stringify([{ clientRequestId: "a-1", drop: { id: "optimistic-a-1" } }]);
    const switched = fakeStorage({ [DEVICE_ACCOUNT_OWNER_KEY]: "user-a", [OPTIMISTIC_SPILL_STORAGE_KEY]: spills });
    expect(bindDeviceAccountOwner("user-b", switched)).toBe(true);
    expect(switched.getItem(OPTIMISTIC_SPILL_STORAGE_KEY)).toBeNull();

    const signedOut = fakeStorage({ [DEVICE_ACCOUNT_OWNER_KEY]: "user-a", [OPTIMISTIC_SPILL_STORAGE_KEY]: spills });
    releaseDeviceAccountOwner(signedOut);
    expect(signedOut.getItem(OPTIMISTIC_SPILL_STORAGE_KEY)).toBeNull();
  });

  it("takes the stored Pub Pal with the account, on a switch and on sign-out", () => {
    // The dock, the map and the recap postcard wear this Pal's name and face,
    // so a second account on the same browser must never inherit it.
    expect(DEVICE_IDENTITY_LOCAL_KEYS).toContain(LOCAL_PAL_KEY);
    const pal = JSON.stringify({ id: "pal-a", ownerId: "user-a", name: "Ripley" });
    const switched = fakeStorage({ [DEVICE_ACCOUNT_OWNER_KEY]: "user-a", [LOCAL_PAL_KEY]: pal });
    expect(bindDeviceAccountOwner("user-b", switched)).toBe(true);
    expect(switched.getItem(LOCAL_PAL_KEY)).toBeNull();

    const signedOut = fakeStorage({ [DEVICE_ACCOUNT_OWNER_KEY]: "user-a", [LOCAL_PAL_KEY]: pal });
    releaseDeviceAccountOwner(signedOut);
    expect(signedOut.getItem(LOCAL_PAL_KEY)).toBeNull();
  });

  it("sign-out drops the set AND the claim that anyone owns it", () => {
    releaseDeviceAccountOwner(device.local, device.session);
    expect(device.local.getItem("pubmax_handle")).toBeNull();
    expect(deviceAccountOwner(device.local)).toBeNull();
    // A sign-out followed by a fresh sign-in must not re-clear on a clean slate
    // and must stamp the arriving account.
    expect(bindDeviceAccountOwner("user-b", device.local, device.session)).toBe(
      true,
    );
    expect(deviceAccountOwner(device.local)).toBe("user-b");
  });

  it("survives blocked storage without throwing", () => {
    const blocked = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
      removeItem: () => {
        throw new Error("denied");
      },
    };
    expect(() => bindDeviceAccountOwner("user-b", blocked)).not.toThrow();
    expect(() => releaseDeviceAccountOwner(blocked)).not.toThrow();
    expect(deviceAccountOwner(blocked)).toBeNull();
    expect(bindDeviceAccountOwner("", fakeStorage())).toBe(false);
  });
});

describe("subscribeDeviceIdentity", () => {
  function storageEvent(key: string | null): Event {
    return Object.assign(new Event("storage"), { key });
  }

  let target: EventTarget;
  beforeEach(() => {
    target = new EventTarget();
    vi.stubGlobal("window", target);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("ignores another tab's writes outside the identity set", () => {
    // A second /social tab writes the auth token, the auth lock and the device
    // session list. None of them is an identity change, and re-reading on them
    // closed the first tab's open composer.
    const onChange = vi.fn();
    const unsubscribe = subscribeDeviceIdentity(onChange);
    for (const key of [
      "sb-pubmaxx-e2e-auth-token",
      "lswt-0.1",
      "pubmax_device_sessions_v1",
      "pubmax-tour-v1-done",
    ]) {
      target.dispatchEvent(storageEvent(key));
    }
    expect(onChange).not.toHaveBeenCalled();
    unsubscribe();
  });

  it("re-reads on another tab's identity write, owner stamp or clear", () => {
    const onChange = vi.fn();
    const unsubscribe = subscribeDeviceIdentity(onChange);
    target.dispatchEvent(storageEvent("pubmax_handle"));
    target.dispatchEvent(storageEvent(DEVICE_ACCOUNT_OWNER_KEY));
    target.dispatchEvent(storageEvent(null));
    target.dispatchEvent(new Event(DEVICE_IDENTITY_CHANGED_EVENT));
    expect(onChange).toHaveBeenCalledTimes(4);
    unsubscribe();
    target.dispatchEvent(storageEvent("pubmax_handle"));
    target.dispatchEvent(new Event(DEVICE_IDENTITY_CHANGED_EVENT));
    expect(onChange).toHaveBeenCalledTimes(4);
  });
});

describe("liveAccountDeparted", () => {
  it("is true when a signed-in account leaves for another account or for nobody", () => {
    expect(liveAccountDeparted("account-a", "account-b")).toBe(true);
    expect(liveAccountDeparted("account-a", null)).toBe(true);
  });

  it("is false for the same account and for a sign-in from signed out", () => {
    expect(liveAccountDeparted("account-a", "account-a")).toBe(false);
    expect(liveAccountDeparted(null, "account-a")).toBe(false);
    expect(liveAccountDeparted(null, null)).toBe(false);
  });
});
