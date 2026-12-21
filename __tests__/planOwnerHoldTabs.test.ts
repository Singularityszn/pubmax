// @vitest-environment jsdom

import { expect, it, vi } from "vitest";

import { bindDeviceAccountOwner, DEVICE_ACCOUNT_OWNER_KEY, setAsideDeviceOwnerPlan } from "@/lib/deviceAccountIdentity";
import { composerAcceptanceStorage, readComposerAcceptanceRecords } from "@/lib/planComposerHandoff";
import { chooseOwnerPlan, PLAN_OWNER_HOLD_KEY, ownerPlansToChoose, tabHoldsDevicePlan } from "@/lib/planOwnerHold";

const ROUTE = "pubmax:plan-route-draft:v2";
const DRAFT = "pubmax:plan-draft:v2";
const bind = () => bindDeviceAccountOwner("user-a", localStorage, sessionStorage);
const asked = () => ownerPlansToChoose(localStorage, sessionStorage, "user-a");
const answer = (plan: "front" | "waiting", shown = asked()!) => chooseOwnerPlan(localStorage, sessionStorage, "user-a", shown[plan]);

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
