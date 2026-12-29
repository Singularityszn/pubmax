// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";

import { bindDeviceAccountOwner, DEVICE_ACCOUNT_OWNER_KEY, markGuestTab, setAsideDeviceOwnerPlan, settleOwnerPlanSave } from "@/lib/deviceAccountIdentity";
import { noteTabSignIn } from "@/lib/guestPlanProof";
import { composerAcceptanceStorage, readComposerAcceptanceRecords } from "@/lib/planComposerHandoff";
import { switchOnboardingPlan } from "@/lib/planOnboardingRecoveryStorage";
import { chooseOwnerPlan, PLAN_OWNER_HOLD_KEY, PLAN_OWNER_HOLD_TURNED_KEY, ownerPlansToChoose, readPlanOwnerHold, tabHoldsDevicePlan } from "@/lib/planOwnerHold";
import { holdGuestPlanForTabSignIn, keepGuestPlanForSignIn, showTabPlan } from "@/lib/planSignIn";

const ROUTE = "pubmax:plan-route-draft:v2";
const DRAFT = "pubmax:plan-draft:v2";
const bind = () => bindDeviceAccountOwner("user-a", localStorage, sessionStorage);
const asked = () => ownerPlansToChoose(localStorage, sessionStorage, "user-a");
const answer = (plan: "front" | "waiting", shown = asked()!) => chooseOwnerPlan(localStorage, sessionStorage, "user-a", shown[plan]);

it("refreshes an open Plan when the returning owner clears a visitor's only route", () => {
  bind();
  setAsideDeviceOwnerPlan(localStorage, sessionStorage, true);
  markGuestTab(localStorage, sessionStorage, true);
  localStorage.setItem(ROUTE, "visitor's Soho route");
  showTabPlan(localStorage, sessionStorage, readComposerAcceptanceRecords().local);
  const before = readPlanOwnerHold().revision;
  bind();
  expect(localStorage.getItem(ROUTE)).toBeNull();
  expect(readPlanOwnerHold().revision).toBeGreaterThan(before);
});

it("never writes over the Plan that came back, from a tab that still holds the one another tab saved", () => {
  localStorage.setItem(DEVICE_ACCOUNT_OWNER_KEY, "user-a");
  localStorage.setItem(ROUTE, "Soho route");
  setAsideDeviceOwnerPlan(localStorage, sessionStorage);
  localStorage.setItem(ROUTE, "Camden route");
  sessionStorage.setItem(DRAFT, "Camden request");
  bind();
  expect(answer("front")).toBe("opened");
  const otherTab = { ...sessionStorage };
  // Two tabs bind in the same moment, and an unchanged write by one would hide the move by the other.
  const writes = vi.spyOn(Storage.prototype, "setItem");
  bind();
  expect(writes.mock.calls.map(([key]) => key)).not.toContain(PLAN_OWNER_HOLD_KEY);
  writes.mockRestore();

  // This tab saves Camden, so the older Soho Plan returns to the device.
  localStorage.removeItem(ROUTE);
  sessionStorage.removeItem(DRAFT);
  bind();
  expect(localStorage.getItem(ROUTE)).toBe("Soho route");

  sessionStorage.clear();
  for (const [key, value] of Object.entries(otherTab)) sessionStorage.setItem(key, value);
  const route = composerAcceptanceStorage(localStorage, { ...readComposerAcceptanceRecords(), identity: null }, "local")!;
  expect(() => route.setItem(ROUTE, "Camden route")).toThrow();
  expect(() => route.removeItem(ROUTE)).toThrow();
  expect(localStorage.getItem(ROUTE)).toBe("Soho route");

  // Once its account answers, the other tab follows the device, and its own request waits.
  bind();
  expect(sessionStorage.getItem(DRAFT)).toBeNull();
  expect(asked()?.waiting.records).toMatchObject({ [DRAFT]: "Camden request" });
});

function showTab(tab: Record<string, string>) {
  sessionStorage.clear();
  for (const [key, value] of Object.entries(tab)) sessionStorage.setItem(key, value);
}

/** The account's older Soho Plan and newer Camden Plan, asked about in two tabs. */
function askInTwoTabs() {
  localStorage.clear();
  sessionStorage.clear();
  localStorage.setItem(DEVICE_ACCOUNT_OWNER_KEY, "user-a");
  localStorage.setItem(ROUTE, "Soho route");
  setAsideDeviceOwnerPlan(localStorage, sessionStorage);
  localStorage.setItem(ROUTE, "Camden route");
  sessionStorage.setItem(DRAFT, "Camden request");
  bind();
  const one = { tab: { ...sessionStorage }, shown: asked()! };
  sessionStorage.clear();
  bind();
  return { one, two: asked()! };
}

const NAMED = { front: ["Camden route", "Camden request"], waiting: ["Soho route", null] } as const;
const inFront = () => [localStorage.getItem(ROUTE), sessionStorage.getItem(DRAFT)];

it.each([["front", "front"], ["front", "waiting"], ["waiting", "front"], ["waiting", "waiting"]] as const)(
  "opens the plan that the button names after another tab answered %s and this one answers %s", (first, second) => {
    const { one, two } = askInTwoTabs();
    expect(answer(first, two)).toBe("opened");
    expect(localStorage.getItem(ROUTE)).toBe(NAMED[first][0]);

    showTab(one.tab);
    expect(answer(second, one.shown)).toBe("opened");
    expect([inFront(), asked(), tabHoldsDevicePlan(localStorage, sessionStorage)]).toEqual([NAMED[second], null, true]);
    bind();
    expect([inFront(), asked()]).toEqual([NAMED[second], null]);

    // The chosen plan is done, and the other one returns.
    localStorage.removeItem(ROUTE);
    sessionStorage.removeItem(DRAFT);
    bind();
    expect(inFront()).toEqual(NAMED[second === "front" ? "waiting" : "front"]);
  });

it("changes nothing when another tab finished the plan that the button names", () => {
  const { one, two } = askInTwoTabs();
  answer("waiting", two);
  localStorage.removeItem(ROUTE);
  bind();
  showTab(one.tab);
  const before = JSON.stringify([{ ...localStorage }, { ...sessionStorage }]);
  expect(answer("waiting", one.shown)).toBe("gone");
  expect(JSON.stringify([{ ...localStorage }, { ...sessionStorage }])).toBe(before);
  expect(answer("front", one.shown)).toBe("opened");
  expect(inFront()).toEqual(NAMED.front);
});

it("holds no save back for a damaged record", () => {
  localStorage.setItem(PLAN_OWNER_HOLD_KEY, JSON.stringify({ owner: "user-a" }));
  expect(tabHoldsDevicePlan(localStorage, sessionStorage)).toBe(true);
});

/**
 * Tabs with one device storage, as a browser gives it to them: a tab reads its own writes at once, and the writes
 * of another tab only when they reach it. A later write of its own hides an earlier one that comes late.
 */
function browser() {
  let writes = 0;
  type Entry = { order: number; value: string | null };
  type Tab = { late: (() => void)[]; see: () => void; wake: () => void; hear: (order: number, key: string, value: string | null) => void; catchUp: (count?: number) => void; do: <T>(act: () => T) => T };
  const tabs: Tab[] = [];
  const views: Map<string, Entry>[] = [];
  const saved = () => {
    const last = new Map<string, Entry & { key: string }>();
    for (const view of views) for (const [key, entry] of view) if (entry.order > (last.get(key)?.order ?? 0)) last.set(key, { key, ...entry });
    return [...last.values()];
  };
  const settle = () => { while (tabs.some((tab) => tab.late.length > 0)) for (const tab of tabs) tab.catchUp(); };
  function openTab() {
    const view = new Map<string, Entry>();
    const own = new Map<string, string>();
    const late: (() => void)[] = [];
    const tab: Tab = {
      late,
      hear: (order, key, value) => {
        late.push(() => {
          if (order > (view.get(key)?.order ?? 0)) view.set(key, { order, value });
          // The page looks after the changes that already wait behind this one.
          if (key === PLAN_OWNER_HOLD_TURNED_KEY) late.push(() => tab.do(() => settleOwnerPlanSave(localStorage, sessionStorage)));
        });
      },
      /** A tab that slept sees the newest storage before it hears of the first change. */
      see: () => { for (const { key, value, order } of saved()) view.set(key, { order, value }); },
      wake: () => { tab.see(); tab.catchUp(); },
      /** The first `count` writes of the other tabs reach this one. */
      catchUp: (count = Infinity) => { for (let done = 0; done < count && late.length > 0; done += 1) late.shift()!(); },
      do: (act) => {
        vi.stubGlobal("localStorage", device);
        vi.stubGlobal("sessionStorage", session);
        return act();
      },
    };
    const session = store(() => own.keys(), (key) => own.get(key) ?? null, (key, value) => { if (value === null) own.delete(key); else own.set(key, value); });
    const device = store(
      () => [...view].filter(([, { value }]) => value !== null).map(([key]) => key)[Symbol.iterator](),
      (key) => view.get(key)?.value ?? null,
      (key, value) => {
        writes += 1;
        view.set(key, { order: writes, value });
        for (const other of tabs) if (other !== tab) other.hear(writes, key, value);
      },
    );
    for (const { key, value, order } of saved()) view.set(key, { order, value });
    tabs.push(tab);
    views.push(view);
    return tab;
  }
  return { openTab, settle, saved };
}

function store(keys: () => Iterator<string>, get: (key: string) => string | null, set: (key: string, value: string | null) => void): Storage {
  const list = () => [...{ [Symbol.iterator]: keys }];
  return {
    getItem: get, setItem: (key, value) => { set(key, value); }, removeItem: (key) => { if (get(key) !== null) set(key, null); },
    key: (index) => list()[index] ?? null, get length() { return list().length; }, clear: () => list().forEach((key) => set(key, null)),
  };
}

const route = (pub: string, savedAt = "2026-12-21T18:00:00Z") => JSON.stringify({ pub, savedAt });
const save = (value: string) => composerAcceptanceStorage(localStorage, { ...readComposerAcceptanceRecords(), identity: null }, "local")!.setItem(ROUTE, value);
const clear = () => composerAcceptanceStorage(localStorage, { ...readComposerAcceptanceRecords(), identity: null }, "local")!.removeItem(ROUTE);
const devicePlans = (at: ReturnType<typeof browser>) => at.saved().filter(({ key, value }) => key.endsWith(ROUTE) && value !== null).map(({ value }) => value).sort();
const leave = () => setAsideDeviceOwnerPlan(localStorage, sessionStorage);

describe("two tabs that do not hear each other at once", () => {
  afterEach(() => vi.unstubAllGlobals());

  /** The owner's Soho Plan in both tabs, with a request in the first. */
  function ownerInTwoTabs() {
    const at = browser();
    const one = at.openTab();
    one.do(() => { bind(); save(route("Soho")); sessionStorage.setItem(DRAFT, "Soho request"); });
    const two = at.openTab();
    two.do(bind);
    at.settle();
    return { at, one, two };
  }

  /** Then a visitor's Camden Plan from the second tab, and the owner is back in both. */
  function questionInTwoTabs() {
    const tabs = ownerInTwoTabs();
    for (const tab of [tabs.one, tabs.two]) { tab.do(leave); tabs.at.settle(); }
    tabs.two.do(() => save(route("Camden")));
    tabs.at.settle();
    for (const tab of [tabs.two, tabs.one]) { tab.do(bind); tabs.at.settle(); }
    return tabs;
  }

  it.each(["one", "two"] as const)("gives the owner whose session ended only the plan of the tab they sign in from, in any order of three tabs (tab %s signs in)", (from) => {
    const token = `h.${btoa(JSON.stringify({ sub: "user-a" }))}.s`;
    for (const order of ["one two three", "one three two", "two one three", "two three one", "three one two", "three two one"]) for (const heard of [0, 1, 2, 4, 8, Infinity]) {
      const { at, one, two } = ownerInTwoTabs();
      const three = at.openTab();
      const tabs = { one, two, three };
      for (const tab of Object.values(tabs)) { tab.do(() => { setAsideDeviceOwnerPlan(localStorage, sessionStorage, true); markGuestTab(localStorage, sessionStorage, true); }); at.settle(); }
      for (const [tab, pub] of [[one, "Camden"], [two, "Clapham"]] as const) {
        tab.do(() => { save(route(pub)); sessionStorage.setItem(DRAFT, `${pub} request`); showTabPlan(localStorage, sessionStorage, { [ROUTE]: route(pub) }); });
        at.settle();
      }
      tabs[from].do(() => {
        keepGuestPlanForSignIn(localStorage, sessionStorage);
        noteTabSignIn(sessionStorage, token);
        holdGuestPlanForTabSignIn(localStorage, sessionStorage, token);
      });
      at.settle();
      for (const name of order.split(" ")) {
        tabs[name as keyof typeof tabs].do(bind);
        for (const tab of Object.values(tabs)) tab.catchUp(heard);
      }
      at.settle();
      const pub = from === "one" ? "Camden" : "Clapham";
      const where = `${order}, ${heard} heard`;
      expect(devicePlans(at), where).toEqual([route(pub), route("Soho")].sort());
      tabs[from].do(() => {
        expect(inFront(), where).toEqual([route(pub), `${pub} request`]);
        expect(asked()?.waiting.records, where).toMatchObject({ [ROUTE]: route("Soho") });
      });
      tabs[from === "one" ? "two" : "one"].do(() => expect(sessionStorage.getItem(DRAFT), where).toBeNull());
      // The owner's own request waits in the tab where they left it.
      one.do(() => expect(JSON.stringify({ ...Object.fromEntries(Array.from({ length: sessionStorage.length }, (_, index) => [sessionStorage.key(index)!, sessionStorage.getItem(sessionStorage.key(index)!)])) }), where).toContain("Soho request"));
    }
  });

  it("shows the newest plan in a tab that missed the owner's departure, and keeps its older request with the older plan", () => {
    const { at, one, two } = ownerInTwoTabs();
    two.do(() => { leave(); save(route("Camden")); bind(); });
    at.settle();
    const before = readPlanOwnerHold().revision;
    one.do(() => {
      bind();
      expect(inFront()).toEqual([route("Camden"), null]);
      expect(asked()?.waiting.records).toMatchObject({ [ROUTE]: route("Soho"), [DRAFT]: "Soho request" });
    });
    // The open form reads the plan that the question names.
    expect(readPlanOwnerHold().revision).toBeGreaterThan(before);
  });

  it("reads the newest plan in a tab that was emptied when the owner left", () => {
    const { at, one, two } = ownerInTwoTabs();
    one.do(leave);
    at.settle();
    two.do(() => { leave(); save(route("Camden")); bind(); });
    at.settle();
    const before = readPlanOwnerHold().revision;
    one.do(bind);
    expect(readPlanOwnerHold().revision).toBeGreaterThan(before);
  });

  it("keeps both plans when one tab edits the newest while the other opens the older one", () => {
    const { at, one, two } = questionInTwoTabs();
    const edited = route("Camden, one stop less", "2026-12-21T18:05:00Z");
    two.do(() => expect(answer("waiting")).toBe("opened"));
    one.do(() => save(edited));
    at.settle();
    expect(devicePlans(at)).toEqual([edited, route("Soho")].sort());
    two.do(() => expect([localStorage.getItem(ROUTE), readComposerAcceptanceRecords().local![ROUTE]]).toEqual([route("Soho"), route("Soho")]));
  });

  it("keeps the edit when the other tab opens the older plan before it hears of that edit", () => {
    const { at, one, two } = questionInTwoTabs();
    const edited = route("Camden, one stop less", "2026-12-21T18:05:00Z");
    one.do(() => save(edited));
    two.do(() => expect(answer("waiting")).toBe("opened"));
    at.settle();
    expect(devicePlans(at)).toEqual([edited, route("Soho")].sort());
    two.do(() => expect(localStorage.getItem(ROUTE)).toBe(route("Soho")));
  });

  it("leaves the older plan alone in a tab that slept while the other one opened it and edited it", () => {
    const { at, one, two } = questionInTwoTabs();
    one.do(() => save(route("Camden, edited", "2026-12-21T18:05:00Z")));
    at.settle();
    const edited = route("Soho, edited", "2026-12-21T18:10:00Z");
    two.do(() => { expect(answer("waiting")).toBe("opened"); save(edited); });
    at.settle();
    expect(devicePlans(at)).toEqual([route("Camden, edited", "2026-12-21T18:05:00Z"), edited].sort());
  });

  it.each([["with its route", true], ["with no route yet", false]] as const)(
    "never brings a finished plan back in a tab that slept and once cleared a route itself, %s", (_, hasRoute) => {
      const { at, one, two } = questionInTwoTabs();
      const camden = hasRoute ? [route("Camden, second route", "2026-12-21T18:05:00Z")] : [];
      one.do(clear);
      at.settle();
      two.do(() => { for (const value of camden) save(value); });
      two.do(() => { expect(answer("waiting")).toBe("opened"); clear(); });
      one.wake();
      at.settle();
      expect(devicePlans(at)).toEqual(camden);
    });

  it("leaves a plan that was set aside there, in a tab that slept and once cleared a route itself", () => {
    const { at, one, two } = questionInTwoTabs();
    one.do(clear);
    at.settle();
    two.do(() => { expect(answer("waiting")).toBe("opened"); expect(switchOnboardingPlan(sessionStorage, localStorage, "user-a")).toBe(true); });
    one.wake();
    at.settle();
    expect(devicePlans(at)).toEqual([]);
  });

  it("keeps a finished plan away from a tab that wakes with an edit of the other plan", () => {
    const { at, one, two } = questionInTwoTabs();
    const edited = route("Camden, one stop less", "2026-12-21T18:05:00Z");
    two.do(() => { expect(answer("waiting")).toBe("opened"); clear(); });
    one.do(() => save(edited));
    at.settle();
    expect(devicePlans(at)).toEqual([edited]);
  });

  it("puts the open plan back when the other tab finishes its own plan in the same moment", () => {
    const { at, one, two } = questionInTwoTabs();
    two.do(() => expect(answer("waiting")).toBe("opened"));
    one.do(clear);
    at.settle();
    expect(devicePlans(at)).toEqual([route("Soho")]);
    two.do(() => expect(localStorage.getItem(ROUTE)).toBe(route("Soho")));
  });

  it.each([["and heard of them", true], ["and has heard of none yet", false]] as const)(
    "keeps the request of a tab that slept through two departures with its own plan, %s", (_, hears) => {
      const { at, one, two } = ownerInTwoTabs();
      for (const pub of ["Camden", "Clapham"]) two.do(() => { leave(); save(route(pub)); bind(); });
      if (hears) at.settle(); else one.see();
      one.do(() => {
        bind();
        expect(inFront()).toEqual([route("Clapham"), null]);
        const soho = at.saved().find(({ value }) => value === route("Soho"))!.key;
        expect(sessionStorage.getItem(soho.replace(ROUTE, DRAFT))).toBe("Soho request");
      });
    });

  it("saves nothing over another plan from a tab that heard of a departure and has not followed it", () => {
    const { at, one, two } = ownerInTwoTabs();
    two.do(() => { leave(); save(route("Camden")); bind(); });
    at.settle();
    one.do(() => expect(() => save(route("Soho, edited"))).toThrow());
    expect(devicePlans(at)).toEqual([route("Camden"), route("Soho")]);
  });

  it("puts the open plan back with its last edit when the other tab covered it", () => {
    const { at, one, two } = questionInTwoTabs();
    const [soho, camden] = [route("Soho, edited", "2026-12-21T18:10:00Z"), route("Camden, edited", "2026-12-21T18:11:00Z")];
    two.do(() => { expect(answer("waiting")).toBe("opened"); save(soho); });
    one.do(() => save(camden));
    at.settle();
    expect(devicePlans(at)).toEqual([camden, soho].sort());
    two.do(() => expect(localStorage.getItem(ROUTE)).toBe(soho));
  });

  it("loses no plan when both tabs hear of a sign-out, and then of the return, in the same moment", () => {
    for (let heard = 0; heard < 8; heard += 1) {
      const { at, one, two } = ownerInTwoTabs();
      one.do(leave);
      two.catchUp(heard);
      two.do(leave);
      at.settle();
      for (const tab of [one, two]) tab.do(() => expect([localStorage.getItem(ROUTE), tabHoldsDevicePlan(localStorage, sessionStorage)], `left, ${heard} heard`).toEqual([null, true]));
      two.do(bind);
      one.catchUp(heard);
      one.do(bind);
      at.settle();
      expect(devicePlans(at), `back, ${heard} heard`).toEqual([route("Soho")]);
      one.do(() => expect(inFront(), `back, ${heard} heard`).toEqual([route("Soho"), "Soho request"]));
    }
  });
});
